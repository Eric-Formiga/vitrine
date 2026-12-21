/** O pagamento como o Asaas confirmou, traduzido para o que o pedido guarda. */
export interface ConfirmedPayment {
  asaasPaymentId: string;
  status: 'CONFIRMED' | 'RECEIVED';
  billingType: 'PIX' | 'CREDIT_CARD' | null;
  amountCents: number;
  netAmountCents: number;
}

/**
 * - `paid`: o pedido virou pago agora (estoque baixado, carrinho limpo, `OrderPaid` na outbox);
 * - `already-paid`: já estava pago (aviso repetido ou o RECEIVED depois do CONFIRMED): só o pagamento é atualizado;
 * - `duplicate`: já estava pago por outra cobrança: esta é um segundo pagamento e volta (sugestão do Revisor na T-051);
 * - `amount-mismatch`: o valor pago difere do total: o pedido não muda e o pagamento é estornado (T-051);
 * - `late`: o pedido não pode mais ser pago (expirado, ou sem reserva ativa): o pagamento é estornado (T-051);
 * - `not-found`: nenhum pedido com essa referência.
 */
export type ConfirmOutcome = 'paid' | 'already-paid' | 'duplicate' | 'amount-mismatch' | 'late' | 'not-found';

/** Por que o pagamento é devolvido sem pagar o pedido (AC-175 e o valor diferente do total). */
export type RefundReason = 'LATE_PAYMENT' | 'AMOUNT_MISMATCH' | 'DUPLICATE_PAYMENT';

/** Os motivos gravados em `payments`: o segundo pagamento de um pedido pago não tem linha própria, então não é gravado. */
export type RecordedRefundReason = Exclude<RefundReason, 'DUPLICATE_PAYMENT'>;

export interface RecordedRefund {
  orderId: string;
  asaasPaymentId: string;
  /** O que foi estornado, em centavos. */
  amountCents: number;
  reason: RecordedRefundReason;
  refundedAt: Date;
}

export interface PaymentConfirmationRepository {
  confirm(orderId: string, payment: ConfirmedPayment, paidAt: Date, shipDeadlineAt: Date): Promise<ConfirmOutcome>;
  /** Cartão recusado (AC-174): PENDING_PAYMENT vira PAYMENT_FAILED, com as reservas mantidas. */
  markRefused(orderId: string): Promise<boolean>;
  /**
   * AC-175: grava o estorno no pagamento (REFUNDED, o valor, a data e o motivo, uma vez só) e o fato
   * `LatePaymentRefunded` na outbox, na mesma transação. O pedido fica como está. Devolve falso quando já
   * estava gravado (repetição) ou o pedido não tem pagamento: nada muda e nenhum fato novo sai.
   */
  /** `recorded` agora; `already` gravado antes (repetição); `no-payment` o pedido não tem linha em payments. */
  recordRefund(refund: RecordedRefund): Promise<'recorded' | 'already' | 'no-payment'>;
}

export const PAYMENT_CONFIRMATION_REPOSITORY = Symbol('PAYMENT_CONFIRMATION_REPOSITORY');
