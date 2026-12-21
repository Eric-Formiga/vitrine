import type { LatePaymentRefundedData, OrderExpiredData, OrderPaidBuyerData, OrderPaidSellerData } from '@vitrine/emails';

/** Quem recebe e o que vai no e-mail, já montado a partir do pedido. */
export interface Recipient<T> {
  email: string;
  data: T;
}

export interface OrderPaidMessages {
  /** Nulo se a conta do comprador foi excluída: as lojas ainda recebem, para enviar o pedido. */
  buyer: Recipient<OrderPaidBuyerData> | null;
  sellers: Recipient<OrderPaidSellerData>[];
}

export interface NotificationRepository {
  /** Grava a chave antes do envio; false se esse e-mail já saiu (AC-179). */
  claim(key: string, template: string): Promise<boolean>;
  markSent(key: string): Promise<void>;
  orderPaid(orderId: string): Promise<OrderPaidMessages | null>;
  orderExpired(orderId: string): Promise<Recipient<OrderExpiredData> | null>;
  latePaymentRefunded(orderId: string): Promise<Recipient<LatePaymentRefundedData> | null>;
}

export const NOTIFICATION_REPOSITORY = Symbol('NOTIFICATION_REPOSITORY');
