// Dados simples que cada modelo recebe: nada de Prisma. Quem chama (o trabalhador das
// notificações) monta esses objetos a partir do pedido e passa os valores em centavos.
import type { DateInput } from './format.js';

export interface Email {
  subject: string;
  html: string;
  /** Versão em texto: todo e-mail tem uma. */
  text: string;
}

export interface OrderItemData {
  title: string;
  /** Ex.: "M · Preto". */
  variant?: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
}

/** O que cada loja vende dentro do pedido. */
export interface StoreOrderData {
  storeName: string;
  items: OrderItemData[];
  subtotalCents: number;
  shippingCents: number;
  totalCents: number;
  /** Último dia para a loja despachar. */
  shipBy: DateInput;
}

export interface OrderPaidBuyerData {
  buyerName: string;
  orderCode: string;
  orderUrl: string;
  paidAt: DateInput;
  stores: StoreOrderData[];
  totalCents: number;
}

export interface OrderPaidSellerData {
  orderCode: string;
  /** Link do pedido no painel da loja. */
  orderUrl: string;
  paidAt: DateInput;
  store: StoreOrderData;
}

export interface OrderExpiredData {
  buyerName: string;
  orderCode: string;
  /** Leva de volta ao carrinho para refazer a compra. */
  cartUrl: string;
  totalCents: number;
}

export interface LatePaymentRefundedData {
  buyerName: string;
  orderCode: string;
  orderUrl: string;
  amountCents: number;
  /** Por que o Pix voltou, em uma frase para o comprador. */
  reason: string;
  refundedAt: DateInput;
}
