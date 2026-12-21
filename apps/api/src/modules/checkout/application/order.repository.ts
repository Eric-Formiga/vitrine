import type { CartLine } from '../../cart/domain/cart-review.js';
import type { StoreShipping } from '../../cart/domain/shipping-quote.js';
import type { OrderDraft, ShippingAddressSnapshot } from '../domain/order.js';

/** O que o checkout lê para decidir: o carrinho, o endereço, o frete e a comissão de cada loja. */
export interface CheckoutReader {
  /** Os itens do carrinho da conta com o estado de agora (preço, estoque, "à venda"); vazio sem carrinho. */
  cartLines(userId: string): Promise<CartLine[]>;
  /** O endereço, só se for da pessoa. */
  address(userId: string, addressId: string): Promise<ShippingAddressSnapshot | null>;
  /** A loja da conta, se houver (RN-16). */
  sellerIdOf(userId: string): Promise<string | null>;
  /** A tabela de frete de cada loja que a tem; a que falta não vem. */
  shippingOf(sellerIds: readonly string[]): Promise<Map<string, StoreShipping>>;
  /** A comissão própria de cada loja (nula = padrão). */
  commissionBpsOf(sellerIds: readonly string[]): Promise<Map<string, number | null>>;
}

export const CHECKOUT_READER = Symbol('CHECKOUT_READER');

export interface PlacedOrder {
  orderId: string;
  number: string;
}

export interface NewPayment {
  asaasCheckoutId: string;
  checkoutUrl: string;
  amountCents: number;
}

// Porta: os casos de uso dependem disto, não do Prisma.
export interface OrderRepository {
  /**
   * Numa transação só: reserva cada variante (`UPDATE ... WHERE stock - reserved >= q`, no banco) e
   * cria o pedido, os sub-pedidos, os itens e as reservas. Se uma reserva não couber, nada fica:
   * lança `InsufficientStockError` (ou `ItemUnavailableError`, se a variante saiu da grade).
   */
  place(draft: OrderDraft): Promise<PlacedOrder>;
  /** Liga o pedido ao Checkout do Asaas. */
  recordPayment(orderId: string, payment: NewPayment): Promise<void>;
}

export const ORDER_REPOSITORY = Symbol('ORDER_REPOSITORY');

/** Para onde o Asaas devolve a pessoa (o site); nulo se a API não sabe o endereço do site. */
export const CHECKOUT_SITE_URL = Symbol('CHECKOUT_SITE_URL');
