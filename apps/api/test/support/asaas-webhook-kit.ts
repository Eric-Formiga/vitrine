import request from 'supertest';

import type { Payment } from '../../src/modules/payments/application/payment-gateway.port.js';
import type { TestApp } from './admin-test-kit.js';
import { FakeCheckoutGateway } from './checkout-test-kit.js';

// Kit dos testes do pagamento confirmado (feature confirmacao): o Asaas falso que, além de criar e
// cancelar o Checkout, responde à reconsulta da cobrança; e o aviso, no formato do Asaas.

export const WEBHOOK_TOKEN = 'token-dos-avisos-do-asaas-nos-testes-de-pagamento';

/** O Asaas falso completo: a reconsulta devolve o que o teste pôs em `payments`. */
export class FakeAsaas extends FakeCheckoutGateway {
  readonly payments = new Map<string, Payment>();

  async getPayment(paymentId: string): Promise<Payment> {
    const payment = this.payments.get(paymentId);
    if (!payment) throw new Error(`cobrança ${paymentId} não existe no Asaas falso`);
    return payment;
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
