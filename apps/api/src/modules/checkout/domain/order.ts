// Pedido do checkout (feature checkout, spec 04 H4): regras puras, sem Nest nem banco (ADR-0002).
// Dinheiro é centavo inteiro; o frete nunca paga comissão (ASM-052).
import { createHash } from 'node:crypto';

import type { DomainError } from '../../../shared/errors/domain-error.js';
import type { Address } from '../../addresses/domain/address.js';
import { OwnProductError } from '../../cart/domain/cart-errors.js';
import type { CartLine, CartReview } from '../../cart/domain/cart-review.js';
import type { ShippingQuote } from '../../cart/domain/shipping-quote.js';
import { effectiveCommissionBps } from '../../sellers/domain/seller.js';
import {
  CartEmptyError,
  InsufficientStockError,
  ItemUnavailableError,
  PriceChangedError,
  ShippingUnavailableError,
} from './checkout-errors.js';

/** Quanto tempo o estoque fica separado para quem vai pagar (RN-6). */
export const RESERVATION_MINUTES = 15;

/**
 * Um pedido pendente só é reaproveitado se ainda tem esta folga de reserva: devolver uma página de
 * pagamento a poucos segundos de vencer faria a pessoa pagar um pedido que expira no meio do pagamento.
 */
export const REUSE_MIN_REMAINING_MS = 2 * 60 * 1000;

/** O endereço como foi na compra: editar ou apagar o endereço depois não muda o pedido. */
export type ShippingAddressSnapshot = Pick<
  Address,
  'recipientName' | 'zipCode' | 'street' | 'number' | 'complement' | 'district' | 'city' | 'state'
>;

/** `VT-000123`: seis dígitos, ou mais quando passar de um milhão. */
export function formatOrderNumber(sequence: number | bigint): string {
  return `VT-${sequence.toString().padStart(6, '0')}`;
}

/** Comissão sobre o subtotal, em centavos inteiros: meio centavo sobe (o mesmo de `Math.round`, sem ponto flutuante). */
export function commissionCents(subtotalCents: number, commissionBps: number): number {
  return Math.floor((subtotalCents * commissionBps + 5000) / 10_000);
}

// ── Conferências (AC-160) ────────────────────────────────────────────────────────────────────

/** Itens cujo preço de agora difere do que o carrinho mostrou por último (ASM-050). */
function priceChanges(lines: readonly CartLine[]) {
  return lines
    .filter((line) => line.priceCents !== line.priceSeenCents)
    .map((line) => ({ variantId: line.variantId, title: line.title, fromCents: line.priceSeenCents, toCents: line.priceCents }));
}

/** Itens com mais unidades no carrinho do que há livres (AC-160). */
function shortages(lines: readonly CartLine[]) {
  return lines
    .filter((line) => line.quantity > line.free)
    .map((line) => ({ variantId: line.variantId, title: line.title, requested: line.quantity, available: Math.max(line.free, 0) }));
}

/**
 * O carrinho pode virar pedido? Recusa, nesta ordem: vazio (422), item da própria loja (422, RN-16),
 * preço mudado (409), sem estoque (409) e item fora de venda (409). Os de preço e estoque só olham
 * o que está à venda, porque o resto já é "fora de venda".
 */
export function assertCheckoutable(lines: readonly CartLine[], ownSellerId: string | null): void {
  if (lines.length === 0) throw new CartEmptyError();
  if (ownSellerId && lines.some((line) => line.store.id === ownSellerId)) throw new OwnProductError();
  const sellable = lines.filter((line) => line.sellable);
  const changed = priceChanges(sellable);
  if (changed.length > 0) throw new PriceChangedError(changed);
  const short = shortages(sellable);
  if (short.length > 0) throw new InsufficientStockError(short);
  const unavailable = lines.filter((line) => !line.sellable);
  if (unavailable.length > 0) {
    throw new ItemUnavailableError(unavailable.map((line) => ({ variantId: line.variantId, title: line.title })));
  }
}

/** Como a variante está agora, lida na hora em que a reserva não coube. */
export interface VariantNow {
  priceCents: number;
  /** Estoque menos o reservado. */
  free: number;
  /** Produto ativo, loja aprovada e variante na grade. */
  sellable: boolean;
}

/**
 * A reserva de um item não coube: por quê? Fora de venda (ou sumiu), preço diferente do que o pedido
 * congelou, ou falta de estoque, nesta ordem, a mesma das conferências antes de reservar.
 */
export function explainFailedReservation(item: DraftItem, now: VariantNow | null): DomainError {
  if (!now?.sellable) return new ItemUnavailableError([{ variantId: item.variantId, title: item.productTitle }]);
  if (now.priceCents !== item.unitPriceCents) {
    return new PriceChangedError([{ variantId: item.variantId, title: item.productTitle, fromCents: item.unitPriceCents, toCents: now.priceCents }]);
  }
  return new InsufficientStockError([
    { variantId: item.variantId, title: item.productTitle, requested: item.quantity, available: Math.max(now.free, 0) },
  ]);
}

/** Toda loja do pedido precisa ter frete para o CEP (Q-026): senão a compra recusa e nomeia as lojas. */
export function assertShippingAvailable(review: CartReview, quotes: ReadonlyMap<string, ShippingQuote>): void {
  const without = review.groups.filter((group) => quotes.get(group.store.id)?.status !== 'ok').map((group) => group.store);
  if (without.length > 0) throw new ShippingUnavailableError(without);
}

// ── Situação do pedido (AC-166) ───────────────────────────────────────────────────────────

export type OrderStatusName = 'PENDING_PAYMENT' | 'PAID' | 'PAYMENT_FAILED' | 'EXPIRED' | 'COMPLETED' | 'CANCELED';

/** O pedido ainda pode ser pago na página do Asaas? Aguardando (ou com a tentativa falha) e dentro da reserva. */
export function paymentPageStillValid(status: OrderStatusName, reservationExpiresAt: Date, now: Date): boolean {
  return (status === 'PENDING_PAYMENT' || status === 'PAYMENT_FAILED') && reservationExpiresAt.getTime() > now.getTime();
}

// ── Pedido pendente igual (AC-163) ──────────────────────────────────────────────────────────

/** O que o pedido compra: a variante, quantas e por quanto. */
export interface FingerprintItem {
  variantId: string;
  quantity: number;
  unitPriceCents: number;
}

/**
 * A "impressão" do pedido: SHA-256 dos itens (variante, quantidade e preço, em qualquer ordem) e do
 * endereço como será copiado. Mudou um item, uma quantidade, um preço ou uma letra do endereço, é
 * outro pedido. O preço entra para quem viu o preço cair não pagar o antigo.
 */
export function fingerprintOf(items: readonly FingerprintItem[], address: ShippingAddressSnapshot): string {
  const lines = items
    .map((item) => `${item.variantId}:${item.quantity}:${item.unitPriceCents}`)
    .toSorted();
  const where = [address.recipientName, address.zipCode, address.street, address.number, address.complement ?? '', address.district, address.city, address.state];
  return createHash('sha256').update(JSON.stringify({ lines, where })).digest('hex');
}

// ── O pedido a gravar ────────────────────────────────────────────────────────────────────────

export interface DraftItem {
  variantId: string;
  productTitle: string;
  variantLabel: string;
  imageUrl: string | null;
  unitPriceCents: number;
  quantity: number;
  totalCents: number;
}

export interface DraftSellerOrder {
  sellerId: string;
  storeName: string;
  items: DraftItem[];
  itemsSubtotalCents: number;
  shippingCents: number;
  commissionBps: number;
  commissionCents: number;
  /** O repasse da loja: subtotal - comissão + frete. */
  payoutAmountCents: number;
}

export interface OrderDraft {
  userId: string;
  address: ShippingAddressSnapshot;
  /** A impressão do pedido ({@link fingerprintOf}): o que o pedido pendente igual reaproveita (AC-163). */
  fingerprint: string;
  sellerOrders: DraftSellerOrder[];
  itemsTotalCents: number;
  shippingTotalCents: number;
  grandTotalCents: number;
  expiresAt: Date;
}

export interface DraftInput {
  userId: string;
  address: ShippingAddressSnapshot;
  /** A leitura conferida do carrinho (a mesma regra que o carrinho mostra). */
  review: CartReview;
  quotes: ReadonlyMap<string, ShippingQuote>;
  /** A comissão própria de cada loja; nula ou ausente usa a padrão (RN-3). */
  commissions: ReadonlyMap<string, number | null>;
  /** A URL pública da foto; nula se o armazenamento não está configurado. */
  imageUrlOf: (path: string) => string | null;
  now: Date;
}

function draftSellerOrder(group: CartReview['groups'][number], input: DraftInput): DraftSellerOrder {
  const quote = input.quotes.get(group.store.id);
  const shippingCents = quote?.status === 'ok' ? quote.priceCents : 0;
  const commissionBps = effectiveCommissionBps({ commissionBps: input.commissions.get(group.store.id) ?? null });
  const commission = commissionCents(group.subtotalCents, commissionBps);
  return {
    sellerId: group.store.id,
    storeName: group.store.name,
    items: group.items.map((item) => ({
      variantId: item.variantId,
      productTitle: item.title,
      variantLabel: `${item.size} / ${item.color}`,
      imageUrl: item.coverPath ? input.imageUrlOf(item.coverPath) : null,
      unitPriceCents: item.priceCents,
      quantity: item.quantity,
      totalCents: item.totalCents,
    })),
    itemsSubtotalCents: group.subtotalCents,
    shippingCents,
    commissionBps,
    commissionCents: commission,
    payoutAmountCents: group.subtotalCents - commission + shippingCents,
  };
}

/** Um sub-pedido por loja, com preço, frete e comissão congelados; o estoque vence em {@link RESERVATION_MINUTES}. */
export function buildOrderDraft(input: DraftInput): OrderDraft {
  const sellerOrders = input.review.groups.map((group) => draftSellerOrder(group, input));
  const itemsTotalCents = sellerOrders.reduce((sum, so) => sum + so.itemsSubtotalCents, 0);
  const shippingTotalCents = sellerOrders.reduce((sum, so) => sum + so.shippingCents, 0);
  return {
    userId: input.userId,
    address: input.address,
    fingerprint: fingerprintOf(
      sellerOrders.flatMap((sellerOrder) => sellerOrder.items),
      input.address,
    ),
    sellerOrders,
    itemsTotalCents,
    shippingTotalCents,
    grandTotalCents: itemsTotalCents + shippingTotalCents,
    expiresAt: new Date(input.now.getTime() + RESERVATION_MINUTES * 60_000),
  };
}
