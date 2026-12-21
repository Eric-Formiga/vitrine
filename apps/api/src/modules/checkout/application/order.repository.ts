import type { CartLine } from '../../cart/domain/cart-review.js';
import type { StoreShipping } from '../../cart/domain/shipping-quote.js';
import type { OrderDraft, OrderStatusName, ShippingAddressSnapshot } from '../domain/order.js';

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

/** Um pedido que deixou de segurar estoque, e o Checkout dele no Asaas, que precisa ser cancelado (se chegou a existir). */
export interface ExpiredOrder {
  orderId: string;
  checkoutId: string | null;
}

export interface PlacedOrder {
  orderId: string;
  number: string;
  /** Os pedidos pendentes anteriores da mesma pessoa, que este pedido novo substituiu (a reserva deles foi solta). */
  superseded: ExpiredOrder[];
}

/** O pedido já criado, como a resposta do checkout o mostra. */
export interface StartedOrder {
  orderId: string;
  number: string;
  /** A página de pagamento do Asaas (Pix e cartão). */
  checkoutUrl: string;
  /** Quando a reserva do estoque vence. */
  expiresAt: Date;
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
   * lança `InsufficientStockError` (ou `ItemUnavailableError`, se a variante saiu da grade). Antes de reservar, o
   * pedido pendente anterior da mesma pessoa (outro carrinho ou endereço) expira na mesma transação: o estoque
   * que ele segurava volta a valer para o pedido novo.
   */
  place(draft: OrderDraft): Promise<PlacedOrder>;
  /** Liga o pedido ao Checkout do Asaas. */
  recordPayment(orderId: string, payment: NewPayment): Promise<void>;
  /**
   * AC-163: o pedido da pessoa ainda aguardando o pagamento, dentro da reserva e já com a página de
   * pagamento, com a mesma impressão (itens, preços e endereço). O mais novo, se houver mais de um.
   */
  findPending(userId: string, fingerprint: string): Promise<StartedOrder | null>;
  /**
   * AC-164: o Checkout não saiu. Numa transação só: o pedido aguardando pagamento vira PAYMENT_FAILED e as
   * reservas ativas dele são soltas (`reserved -= q`, na mesma ordem de id da reserva). Quem já mudou o pedido
   * (pago, expirado) não é desfeito: devolve falso e não mexe em nada.
   */
  failPayment(orderId: string): Promise<boolean>;
  /** AC-167: os pedidos aguardando (ou com a tentativa falha) cuja reserva já venceu, os mais antigos primeiro. */
  dueForExpiration(limit: number): Promise<string[]>;
  /**
   * AC-167, AC-168: expira o pedido numa transação só (`UPDATE ... WHERE status IN (...)`: quem perde a corrida
   * com o pagamento, ou com outra expiração, não faz nada e recebe nulo) e solta as reservas ativas dele.
   */
  expire(orderId: string): Promise<ExpiredOrder | null>;
  /** AC-166: a situação do pedido da pessoa; nulo se não existe ou é de outra. */
  statusOf(userId: string, orderId: string): Promise<OrderStatusSnapshot | null>;
}

export interface OrderStatusSnapshot {
  orderId: string;
  number: string;
  status: OrderStatusName;
  reservationExpiresAt: Date;
  /** A página de pagamento gravada, se o pedido chegou a ter uma. */
  checkoutUrl: string | null;
  paidAt: Date | null;
  grandTotalCents: number;
  /** O que cada loja vende no pedido, como foi comprado. */
  stores: PaidStoreOrder[];
}

export interface PaidStoreOrder {
  storeName: string;
  items: { title: string; variantLabel: string; imageUrl: string | null; quantity: number; unitPriceCents: number; totalCents: number }[];
  subtotalCents: number;
  shippingCents: number;
  /** Último instante para a loja despachar; nulo antes do pagamento. */
  shipDeadlineAt: Date | null;
}

export const ORDER_REPOSITORY = Symbol('ORDER_REPOSITORY');

/** Para onde o Asaas devolve a pessoa (o site); nulo se a API não sabe o endereço do site. */
export const CHECKOUT_SITE_URL = Symbol('CHECKOUT_SITE_URL');

/** A resposta de sucesso guardada na chave: o que a pessoa recebeu, em JSON (a data em ISO). */
export interface StoredCheckout {
  orderId: string;
  number: string;
  checkoutUrl: string;
  expiresAt: string;
}

export type IdempotencyClaim =
  /** A chave é nossa: faça o trabalho e termine com `complete` (sucesso) ou `release` (recusa), com este `claimId`. */
  | { kind: 'claimed'; claimId: string }
  /** Já houve um pedido bem-sucedido com esta chave e este corpo: devolva a mesma resposta. */
  | { kind: 'replay'; response: StoredCheckout }
  /** A chave foi usada com outro corpo. */
  | { kind: 'conflict' }
  /** Outra requisição está fazendo o trabalho agora: espere e tente de novo. */
  | { kind: 'busy' };

/** Chaves de idempotência por pessoa (ASM-053): a resposta de sucesso fica guardada por 24 horas. */
export interface IdempotencyStore {
  /**
   * Reserva a chave numa linha antes do trabalho (`INSERT ... ON CONFLICT DO NOTHING`): de duas
   * requisições com a mesma chave ao mesmo tempo, uma só recebe `claimed`. Chave vencida vale como
   * nova; em andamento há mais tempo do que o razoável (o servidor caiu) é retomada.
   */
  claim(userId: string, key: string, requestHash: string): Promise<IdempotencyClaim>;
  /**
   * Guarda a resposta de sucesso (201) e encerra o andamento. Só vale para quem ainda é o dono da chave
   * (`claimId`): se ela foi retomada por outra requisição, não faz nada.
   */
  complete(userId: string, key: string, claimId: string, response: StoredCheckout): Promise<void>;
  /** Recusa ou erro: a chave não guarda nada e pode ser usada de novo. Só o dono atual (`claimId`) a solta. */
  release(userId: string, key: string, claimId: string): Promise<void>;
}

export const IDEMPOTENCY_STORE = Symbol('IDEMPOTENCY_STORE');
