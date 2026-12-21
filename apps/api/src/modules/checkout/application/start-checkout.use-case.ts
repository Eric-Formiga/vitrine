import { setTimeout as sleep } from 'node:timers/promises';

import { Inject, Injectable } from '@nestjs/common';

import { regionOfZip } from '../../../shared/text/zip-region.js';
import { AddressNotFoundError } from '../../addresses/domain/address-errors.js';
import { type CartLine, reviewCart } from '../../cart/domain/cart-review.js';
import { quoteShipping, type ShippingQuote } from '../../cart/domain/shipping-quote.js';
import { STORAGE_GATEWAY, type StorageGateway } from '../../media/application/storage-gateway.port.js';
import { PAYMENT_GATEWAY, type PaymentGateway, type CheckoutItem } from '../../payments/application/payment-gateway.port.js';
import { IdempotencyConflictError, RequestInProgressError } from '../domain/checkout-errors.js';
import { IDEMPOTENCY_POLL_MS, IDEMPOTENCY_WAIT_MS, requestHashOf } from '../domain/idempotency.js';
import {
  assertCheckoutable,
  assertShippingAvailable,
  buildOrderDraft,
  fingerprintOf,
  type OrderDraft,
  RESERVATION_MINUTES,
  type ShippingAddressSnapshot,
} from '../domain/order.js';
import {
  CHECKOUT_READER,
  CHECKOUT_SITE_URL,
  type CheckoutReader,
  IDEMPOTENCY_STORE,
  type IdempotencyStore,
  ORDER_REPOSITORY,
  type OrderRepository,
  type StartedOrder,
  type StoredCheckout,
} from './order.repository.js';

export type StartedCheckout = StartedOrder;

export interface StartCheckoutCommand {
  userId: string;
  addressId: string;
  /** O cabeçalho `Idempotency-Key`, já no formato certo. */
  key: string;
}

/** O Asaas mostra o nome na página de pagamento; nome muito longo é cortado. */
const ITEM_NAME_MAX = 100;

function checkoutItems(draft: OrderDraft): CheckoutItem[] {
  const items = draft.sellerOrders.flatMap((sellerOrder) =>
    sellerOrder.items.map((item) => ({
      name: `${item.productTitle} (${item.variantLabel})`.slice(0, ITEM_NAME_MAX),
      quantity: item.quantity,
      unitAmountCents: item.unitPriceCents,
    })),
  );
  // O Checkout cobra a soma dos itens: o frete entra como mais um (a comissão não o alcança).
  return draft.shippingTotalCents > 0 ? [...items, { name: 'Frete', quantity: 1, unitAmountCents: draft.shippingTotalCents }] : items;
}

const toStored = (started: StartedCheckout): StoredCheckout => ({ ...started, expiresAt: started.expiresAt.toISOString() });
const fromStored = (stored: StoredCheckout): StartedCheckout => ({ ...stored, expiresAt: new Date(stored.expiresAt) });

// AC-159 a AC-163 e AC-165: transforma o carrinho num pedido, uma vez por Idempotency-Key. Reserva a
// chave, confere tudo, reserva o estoque e grava o pedido numa transação, e só então cria o Checkout
// do Asaas: a rede nunca fica segurando uma transação aberta. Só a resposta de sucesso fica guardada
// (ASM-053); uma recusa solta a chave.
@Injectable()
export class StartCheckoutUseCase {
  constructor(
    @Inject(CHECKOUT_READER) private readonly reader: CheckoutReader,
    @Inject(ORDER_REPOSITORY) private readonly orders: OrderRepository,
    @Inject(IDEMPOTENCY_STORE) private readonly keys: IdempotencyStore,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    @Inject(STORAGE_GATEWAY) private readonly storage: StorageGateway,
    @Inject(CHECKOUT_SITE_URL) private readonly siteUrl: string | null,
  ) {}

  async execute({ userId, addressId, key }: StartCheckoutCommand): Promise<StartedCheckout> {
    const siteUrl = this.requireSiteUrl();
    const replay = await this.claim(userId, key, requestHashOf({ addressId }));
    if (replay) return replay;
    try {
      const started = await this.startOrReuse(userId, addressId, siteUrl);
      await this.keys.complete(userId, key, toStored(started));
      return started;
    } catch (error) {
      // A chave não guarda recusa nem falha. Se soltar também falhar, ela vence sozinha (andamento velho).
      await this.keys.release(userId, key).catch(() => undefined);
      throw error;
    }
  }

  /** Sem o endereço do site, o Asaas não teria para onde devolver a pessoa: recusa antes de reservar. */
  private requireSiteUrl(): string {
    if (!this.siteUrl) throw new Error('SITE_URL não configurada: o Checkout do Asaas não sabe para onde devolver o comprador.');
    return this.siteUrl;
  }

  /** AC-162: a chave é nossa (nulo) ou já tem resposta (devolve). Com outra requisição no meio, espera. */
  private async claim(userId: string, key: string, requestHash: string): Promise<StartedCheckout | null> {
    const deadline = Date.now() + IDEMPOTENCY_WAIT_MS;
    for (;;) {
      const claim = await this.keys.claim(userId, key, requestHash);
      if (claim.kind === 'claimed') return null;
      if (claim.kind === 'replay') return fromStored(claim.response);
      if (claim.kind === 'conflict') throw new IdempotencyConflictError();
      if (Date.now() >= deadline) throw new RequestInProgressError();
      await sleep(IDEMPOTENCY_POLL_MS);
    }
  }

  /** AC-163: o pedido pendente igual volta como está; senão, as conferências e um pedido novo. */
  private async startOrReuse(userId: string, addressId: string, siteUrl: string): Promise<StartedCheckout> {
    const lines = await this.reader.cartLines(userId);
    const address = await this.reader.address(userId, addressId);
    const pending = await this.pendingOrder(userId, lines, address);
    if (pending) return pending;
    return this.create(await this.draftOf(userId, lines, address), siteUrl);
  }

  /** Só há pedido igual a reaproveitar se há itens e endereço: sem eles, as conferências dão o erro certo. */
  private async pendingOrder(userId: string, lines: readonly CartLine[], address: ShippingAddressSnapshot | null): Promise<StartedOrder | null> {
    if (lines.length === 0 || !address) return null;
    const items = lines.map((line) => ({ variantId: line.variantId, quantity: line.quantity, unitPriceCents: line.priceCents }));
    return this.orders.findPending(userId, fingerprintOf(items, address));
  }

  private async create(draft: OrderDraft, siteUrl: string): Promise<StartedCheckout> {
    const placed = await this.orders.place(draft);
    const hosted = await this.gateway.createCheckout({
      reference: placed.orderId,
      items: checkoutItems(draft),
      expiresInMinutes: RESERVATION_MINUTES,
      successUrl: `${siteUrl}/checkout/confirmacao?pedido=${placed.orderId}`,
      cancelUrl: `${siteUrl}/checkout`,
      expiredUrl: `${siteUrl}/checkout/confirmacao?pedido=${placed.orderId}`,
    });
    await this.orders.recordPayment(placed.orderId, {
      asaasCheckoutId: hosted.id,
      checkoutUrl: hosted.url,
      amountCents: draft.grandTotalCents,
    });
    return { orderId: placed.orderId, number: placed.number, checkoutUrl: hosted.url, expiresAt: draft.expiresAt };
  }

  /** As conferências (AC-160) e o pedido a gravar, tudo antes de tocar no estoque. */
  private async draftOf(userId: string, lines: readonly CartLine[], address: ShippingAddressSnapshot | null): Promise<OrderDraft> {
    assertCheckoutable(lines, await this.reader.sellerIdOf(userId));
    if (!address) throw new AddressNotFoundError();
    const review = reviewCart(lines);
    const storeIds = review.groups.map((group) => group.store.id);
    const quotes = await this.quotes(address, review.groups, storeIds);
    assertShippingAvailable(review, quotes);
    return buildOrderDraft({
      userId,
      address,
      review,
      quotes,
      commissions: await this.reader.commissionBpsOf(storeIds),
      imageUrlOf: (path) => this.storage.publicUrl(path),
      now: new Date(),
    });
  }

  /** O frete de cada loja para o CEP do endereço; CEP fora das faixas conhecidas não tem frete para ninguém. */
  private async quotes(
    address: ShippingAddressSnapshot,
    groups: ReturnType<typeof reviewCart>['groups'],
    storeIds: readonly string[],
  ): Promise<Map<string, ShippingQuote>> {
    const region = regionOfZip(address.zipCode);
    if (!region) return new Map();
    const settings = await this.reader.shippingOf(storeIds);
    return new Map(groups.map((group) => [group.store.id, quoteShipping(settings.get(group.store.id) ?? null, region, group.subtotalCents)]));
  }
}
