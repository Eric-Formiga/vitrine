import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { OutboxRelay } from '../../../shared/outbox/outbox-relay.js';
import { PaymentEvents, type PaymentNotice } from '../../payments/application/payment-events.js';
import type { Payment } from '../../payments/application/payment-gateway.port.js';
import { shipDeadline } from '../domain/business-days.js';
import {
  type ConfirmedPayment,
  PAYMENT_CONFIRMATION_REPOSITORY,
  type PaymentConfirmationRepository,
} from './payment-confirmation.repository.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Avisos de cartão recusado no Checkout do Asaas. */
const REFUSAL_EVENTS = new Set(['PAYMENT_CREDIT_CARD_CAPTURE_REFUSED', 'PAYMENT_REPROVED_BY_RISK_ANALYSIS']);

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
    if (outcome === 'amount-mismatch') {
      this.logger.error({ orderId, paymentId: payment.asaasPaymentId, amountCents: payment.amountCents, msg: 'ALERTA: valor pago diferente do total do pedido; nada foi marcado' });
    }
    if (outcome === 'late') {
      this.logger.warn({ orderId, paymentId: payment.asaasPaymentId, msg: 'pagamento de um pedido que não pode mais ser pago (expirado ou sem reserva)' });
    }
  }
}
