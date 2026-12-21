// Os fatos do pedido que saem pela outbox (feature confirmacao, T-049) e chegam a quem reage a
// eles, como as notificações. A mensagem leva só ids: quem a recebe lê o resto do banco.

export const ORDER_EVENTS = ['OrderPaid', 'OrderExpired', 'LatePaymentRefunded'] as const;
export type OrderEventType = (typeof ORDER_EVENTS)[number];

export interface OrderEventMessage {
  /** Id do evento na outbox: o mesmo em toda nova entrega do mesmo fato. */
  eventId: string;
  orderId: string;
}

/** A fila do pg-boss de cada tipo de evento. */
export const eventQueue = (type: OrderEventType): string => `events.${type}`;
