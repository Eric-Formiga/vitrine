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
 * - `amount-mismatch`: o valor pago difere do total: nada muda;
 * - `late`: o pedido não pode mais ser pago (expirado, ou sem reserva ativa): o reembolso é da T-051;
 * - `not-found`: nenhum pedido com essa referência.
 */
export type ConfirmOutcome = 'paid' | 'already-paid' | 'amount-mismatch' | 'late' | 'not-found';

export interface PaymentConfirmationRepository {
  confirm(orderId: string, payment: ConfirmedPayment, paidAt: Date, shipDeadlineAt: Date): Promise<ConfirmOutcome>;
  /** Cartão recusado (AC-174): PENDING_PAYMENT vira PAYMENT_FAILED, com as reservas mantidas. */
  markRefused(orderId: string): Promise<boolean>;
}

export const PAYMENT_CONFIRMATION_REPOSITORY = Symbol('PAYMENT_CONFIRMATION_REPOSITORY');
