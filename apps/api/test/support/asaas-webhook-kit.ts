import request from 'supertest';

import type { Payment, RefundInput } from '../../src/modules/payments/application/payment-gateway.port.js';
import { RefundNotAllowedError } from '../../src/modules/payments/domain/payment-errors.js';
import type { TestApp } from './admin-test-kit.js';
import { FakeCheckoutGateway } from './checkout-test-kit.js';

// Kit dos testes do pagamento confirmado (feature confirmacao): o Asaas falso que, além de criar e
// cancelar o Checkout, responde à reconsulta da cobrança; e o aviso, no formato do Asaas.

export const WEBHOOK_TOKEN = 'token-dos-avisos-do-asaas-nos-testes-de-pagamento';

/** O Asaas falso completo: a reconsulta devolve o que o teste pôs em `payments`. */
export class FakeAsaas extends FakeCheckoutGateway {
  readonly payments = new Map<string, Payment>();

  /** Os estornos aceitos, em ordem. */
  readonly refunds: RefundInput[] = [];
  /** Quantos pedidos de estorno ainda são recusados ("Tente novamente em alguns instantes", visto no spike). */
  refusals = 0;

  async getPayment(paymentId: string): Promise<Payment> {
    const payment = this.payments.get(paymentId);
    if (!payment) throw new Error(`cobrança ${paymentId} não existe no Asaas falso`);
    return payment;
  }

  /**
   * Como o Asaas: recusa logo depois do recebimento e estornar mais do que sobrou; aceita o resto. Confere e
   * aplica sem esperar nada no meio (o Asaas atende um estorno por vez da mesma cobrança): dois pedidos ao mesmo
   * tempo não passam juntos do que sobrou.
   */
  async refund(input: RefundInput): Promise<Payment> {
    const payment = this.payments.get(input.paymentId);
    if (!payment) throw new Error(`cobrança ${input.paymentId} não existe no Asaas falso`);
    if (this.refusals > 0) {
      this.refusals--;
      throw new RefundNotAllowedError(['Tente novamente em alguns instantes.']);
    }
    if (payment.refundedAmountCents + input.amountCents > payment.amountCents) {
      throw new RefundNotAllowedError(['O valor total a ser estornado é maior que o valor da cobrança.']);
    }
    this.refunds.push(input);
    const refundedAmountCents = payment.refundedAmountCents + input.amountCents;
    const refunded: Payment = {
      ...payment,
      refundedAmountCents,
      status: refundedAmountCents === payment.amountCents ? 'REFUNDED' : payment.status,
      refunds: [...payment.refunds, { amountCents: input.amountCents, status: 'PENDING', requestedAt: '2026-12-21 12:00:00' }],
    };
    this.payments.set(payment.id, refunded);
    return refunded;
  }

  override reset(): void {
    super.reset();
    this.refunds.length = 0;
    this.refusals = 0;
    this.payments.clear();
  }
}

/** Uma cobrança do Asaas, paga por inteiro, ligada ao pedido pela referência. */
export function asaasPayment(orderId: string, amountCents: number, overrides: Partial<Payment> = {}): Payment {
  return {
    id: `pay_${orderId.slice(-8)}`,
    method: 'PIX',
    status: 'RECEIVED',
    amountCents,
    netAmountCents: amountCents - 99,
    reference: orderId,
    dueDate: '2026-12-21',
    confirmedOn: '2026-12-21',
    receivedOn: '2026-12-21',
    expectedCreditOn: '2026-12-21',
    refunds: [],
    refundedAmountCents: 0,
    ...overrides,
  };
}

/** O aviso como o Asaas manda. O status do aviso é ignorado: vale o da reconsulta. */
export const notifyAsaas = (t: TestApp, eventId: string, event: string, paymentId: string) =>
  request(t.app.getHttpServer())
    .post('/v1/webhooks/asaas')
    .set('asaas-access-token', WEBHOOK_TOKEN)
    .send({ id: eventId, event, payment: { object: 'payment', id: paymentId, status: 'RECEIVED' } });
