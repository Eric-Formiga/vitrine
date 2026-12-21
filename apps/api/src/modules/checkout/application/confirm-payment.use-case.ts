import { createHash } from 'node:crypto';

import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { OutboxRelay } from '../../../shared/outbox/outbox-relay.js';
import { JOB_QUEUE, type JobQueue } from '../../../shared/queue/job-queue.port.js';
import { PaymentEvents, type PaymentNotice } from '../../payments/application/payment-events.js';
import type { Payment } from '../../payments/application/payment-gateway.port.js';
import { shipDeadline } from '../domain/business-days.js';
import {
  type ConfirmedPayment,
  PAYMENT_CONFIRMATION_REPOSITORY,
  type PaymentConfirmationRepository,
} from './payment-confirmation.repository.js';
import { REFUND_LATE_PAYMENT_QUEUE, type RefundLatePaymentJobData } from './refund-late-payment.use-case.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Avisos de cartão recusado no Checkout do Asaas. */
const REFUSAL_EVENTS = new Set(['PAYMENT_CREDIT_CARD_CAPTURE_REFUSED', 'PAYMENT_REPROVED_BY_RISK_ANALYSIS']);

/** Um UUID sempre igual para o mesmo nome (no formato da versão 5): o id do job no pg-boss. */
export function stableJobId(name: string): string {
  const hash = createHash('sha1').update(`vitrine:${name}`).digest();
  hash[6] = (hash[6]! & 0x0f) | 0x50;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function confirmedPayment(payment: Payment): ConfirmedPayment | null {
  if (payment.status !== 'CONFIRMED' && payment.status !== 'RECEIVED') return null;
  return {
    asaasPaymentId: payment.id,
    status: payment.status,
    billingType: payment.method === 'OTHER' ? null : payment.method,
    amountCents: payment.amountCents,
    netAmountCents: payment.netAmountCents,
  };
}

// Pedido pago pelo aviso do Asaas (feature confirmacao, AC-172 a AC-174). O estado vem sempre da
// reconsulta na API do Asaas, nunca do aviso; o pedido é achado pela referência do pagamento
// (= id do pedido, ASM-056). Quem marca é uma transação com UPDATE condicional: repetir, chegar
// fora de ordem ou disputar com a expiração não muda nada duas vezes.
@Injectable()
export class ConfirmPaymentUseCase implements OnModuleInit {
  private readonly logger = new Logger('Pagamentos');

  constructor(
    @Inject(PAYMENT_CONFIRMATION_REPOSITORY) private readonly orders: PaymentConfirmationRepository,
    private readonly paymentEvents: PaymentEvents,
    private readonly relay: OutboxRelay,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
  ) {}

  onModuleInit(): void {
    this.paymentEvents.subscribe((notice) => this.execute(notice));
  }

  async execute({ eventType, payment }: PaymentNotice): Promise<void> {
    const orderId = payment.reference;
    if (!orderId || !UUID.test(orderId)) return;

    const confirmed = confirmedPayment(payment);
    if (confirmed) return this.confirm(orderId, confirmed);
    if (REFUSAL_EVENTS.has(eventType) && (await this.orders.markRefused(orderId))) {
      this.logger.log({ orderId, msg: 'cartão recusado: pedido aguarda nova tentativa no mesmo link' });
    }
  }

  private async confirm(orderId: string, payment: ConfirmedPayment): Promise<void> {
    const paidAt = new Date();
    const outcome = await this.orders.confirm(orderId, payment, paidAt, shipDeadline(paidAt));
    if (outcome === 'paid') {
      this.relay.wake();
      this.logger.log({ orderId, paymentId: payment.asaasPaymentId, msg: 'pedido pago' });
    }
    if (outcome === 'duplicate') await this.refund(orderId, payment, 'DUPLICATE_PAYMENT', 'segundo pagamento de um pedido já pago');
    if (outcome === 'amount-mismatch') await this.refund(orderId, payment, 'AMOUNT_MISMATCH', 'valor pago diferente do total do pedido');
    if (outcome === 'late') await this.refund(orderId, payment, 'LATE_PAYMENT', 'pagamento de um pedido que não pode mais ser pago (expirado ou sem reserva)');
  }

  /**
   * AC-175: o dinheiro entrou e o pedido não pode ficar com ele: o estorno vai para um job (o webhook responde
   * rápido, e o Asaas pode demorar a liberar o estorno). Se a fila falhar, o erro sobe, o aviso não é dado como
   * processado e o Asaas o reenvia. Mandar duas vezes é seguro: o estorno parte da reconsulta.
   */
  private async refund(orderId: string, payment: ConfirmedPayment, reason: RefundLatePaymentJobData['reason'], why: string): Promise<void> {
    const job: RefundLatePaymentJobData = { orderId, asaasPaymentId: payment.asaasPaymentId, reason };
    // Um job por cobrança (sugestão do Revisor): avisos repetidos não criam estornos que correm juntos.
    await this.queue.send(REFUND_LATE_PAYMENT_QUEUE, job, { id: stableJobId(`refund:${payment.asaasPaymentId}`) });
    this.logger.warn({ orderId, paymentId: payment.asaasPaymentId, amountCents: payment.amountCents, reason, msg: `ALERTA: ${why}; estorno enfileirado` });
  }
}
