import { Inject, Injectable } from '@nestjs/common';

import { regionOfZip } from '../../../shared/text/zip-region.js';
import { AddressNotFoundError } from '../../addresses/domain/address-errors.js';
import { reviewCart } from '../../cart/domain/cart-review.js';
import { quoteShipping, type ShippingQuote } from '../../cart/domain/shipping-quote.js';
import { STORAGE_GATEWAY, type StorageGateway } from '../../media/application/storage-gateway.port.js';
import { PAYMENT_GATEWAY, type PaymentGateway, type CheckoutItem } from '../../payments/application/payment-gateway.port.js';
import {
  assertCheckoutable,
  assertShippingAvailable,
  buildOrderDraft,
  type OrderDraft,
  RESERVATION_MINUTES,
  type ShippingAddressSnapshot,
} from '../domain/order.js';
import {
  CHECKOUT_READER,
  CHECKOUT_SITE_URL,
  type CheckoutReader,
  ORDER_REPOSITORY,
  type OrderRepository,
} from './order.repository.js';

export interface StartedCheckout {
  orderId: string;
  number: string;
  /** A página de pagamento do Asaas (Pix e cartão). */
  checkoutUrl: string;
  /** Quando a reserva do estoque vence. */
  expiresAt: Date;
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

// AC-159, AC-160, AC-161, AC-165: transforma o carrinho num pedido. Primeiro confere tudo, depois
// reserva o estoque e grava o pedido numa transação, e só então cria o Checkout do Asaas: a rede
// nunca fica segurando uma transação aberta.
@Injectable()
export class StartCheckoutUseCase {
  constructor(
    @Inject(CHECKOUT_READER) private readonly reader: CheckoutReader,
    @Inject(ORDER_REPOSITORY) private readonly orders: OrderRepository,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    @Inject(STORAGE_GATEWAY) private readonly storage: StorageGateway,
    @Inject(CHECKOUT_SITE_URL) private readonly siteUrl: string | null,
  ) {}

  async execute(userId: string, addressId: string): Promise<StartedCheckout> {
    const siteUrl = this.requireSiteUrl();
    const draft = await this.draftOf(userId, addressId);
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

  /** Sem o endereço do site, o Asaas não teria para onde devolver a pessoa: recusa antes de reservar. */
  private requireSiteUrl(): string {
    if (!this.siteUrl) throw new Error('SITE_URL não configurada: o Checkout do Asaas não sabe para onde devolver o comprador.');
    return this.siteUrl;
  }

  /** As conferências (AC-160) e o pedido a gravar, tudo antes de tocar no estoque. */
  private async draftOf(userId: string, addressId: string): Promise<OrderDraft> {
    const lines = await this.reader.cartLines(userId);
    assertCheckoutable(lines, await this.reader.sellerIdOf(userId));
    const address = await this.reader.address(userId, addressId);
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
