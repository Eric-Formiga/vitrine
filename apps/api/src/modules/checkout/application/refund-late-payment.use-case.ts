import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { OutboxRelay } from '../../../shared/outbox/outbox-relay.js';
import { JOB_QUEUE, type JobQueue, type WorkOptions } from '../../../shared/queue/job-queue.port.js';
import { PAYMENT_GATEWAY, type PaymentGateway } from '../../payments/application/payment-gateway.port.js';
import { PAYMENT_CONFIRMATION_REPOSITORY, type PaymentConfirmationRepository, type RefundReason } from './payment-confirmation.repository.js';

export const REFUND_LATE_PAYMENT_QUEUE = 'checkout.refund-late-payment';

/** O que a fila leva: o pedido, o pagamento do Asaas e por que ele volta (os ids; o valor vem da reconsulta). */
export interface RefundLatePaymentJobData {
  orderId: string;
  asaasPaymentId: string;
  reason: RefundReason;
}

/**
 * O Asaas recusa o estorno logo depois do recebimento e aceita alguns segundos depois (spike): 6 novas tentativas,
 * a primeira em 10 s e dobrando (cerca de 10 minutos). Esgotadas, o alerta vai para o log, com o pedido e o pagamento.
 */
export const REFUND_RETRY = { retryLimit: 6, retryDelaySeconds: 10, retryBackoff: true } as const;

const DESCRIPTION: Record<RefundReason, string> = {
  LATE_PAYMENT: 'Pagamento recebido depois que a reserva do pedido venceu',
  AMOUNT_MISMATCH: 'Pagamento de valor diferente do total do pedido',
  DUPLICATE_PAYMENT: 'Segundo pagamento de um pedido que já estava pago',
};

// AC-175: estorna por inteiro o pagamento que não pagou o pedido (chegou depois de a reserva vencer, ou com valor
// diferente do total) e grava o fato para o comprador receber o aviso. Cada execução parte da reconsulta da cobrança
// no Asaas: o que já foi estornado lá não é estornado de novo, nem gravado ou avisado de novo, e uma tentativa que
// falhou no meio é refeita sem risco. O pedido fica como está.
@Injectable()
export class RefundLatePaymentUseCase {
  private readonly logger = new Logger('Estornos');

  constructor(
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    @Inject(PAYMENT_CONFIRMATION_REPOSITORY) private readonly payments: PaymentConfirmationRepository,
    private readonly relay: OutboxRelay,
  ) {}

  async execute({ orderId, asaasPaymentId, reason }: RefundLatePaymentJobData): Promise<void> {
    const payment = await this.gateway.getPayment(asaasPaymentId);
    if (payment.reference !== orderId) {
      this.logger.error({ orderId, asaasPaymentId, msg: 'ALERTA: a cobrança não é deste pedido; nada foi estornado' });
      return;
    }
    const paid = payment.status === 'CONFIRMED' || payment.status === 'RECEIVED';
    const alreadyRefunded = payment.status === 'REFUNDED' || payment.refundedAmountCents >= payment.amountCents;
    if (!paid && !alreadyRefunded) {
      this.logger.warn({ orderId, asaasPaymentId, status: payment.status, msg: 'cobrança sem dinheiro a devolver: nada foi estornado' });
      return;
    }
    // Estorno parcial anterior (ou uma tentativa que o Asaas aceitou mas não chegamos a gravar): só o que falta.
    const remaining = payment.amountCents - payment.refundedAmountCents;
    const current = !alreadyRefunded && remaining > 0
      ? await this.gateway.refund({ paymentId: asaasPaymentId, amountCents: remaining, description: DESCRIPTION[reason] })
      : payment;
    // A conta do Asaas pode exigir autorizar "ações críticas": o estorno existe, mas o dinheiro só sai depois.
    if (current.refunds.some((r) => r.status === 'AWAITING_AUTHORIZATION')) {
      this.logger.error({ orderId, asaasPaymentId, msg: 'ALERTA: autorizar o estorno no painel do Asaas; o dinheiro só sai depois' });
    }
    // O segundo pagamento não tem linha em payments (a do pedido é a do pagamento que valeu): só o log.
    if (reason === 'DUPLICATE_PAYMENT') {
      this.logger.warn({ orderId, asaasPaymentId, amountCents: payment.amountCents, msg: 'segundo pagamento estornado; o pedido continua pago pelo primeiro' });
      return;
    }
    const recorded = await this.payments.recordRefund({ orderId, asaasPaymentId, amountCents: payment.amountCents, reason, refundedAt: new Date() });
    this.afterRecord(orderId, asaasPaymentId, recorded);
    this.logger.log({ orderId, asaasPaymentId, reason, amountCents: payment.amountCents, recorded, msg: 'pagamento estornado' });
  }

  /** Depois de gravar: acorda o relay, ou avisa que não havia onde gravar. */
  private afterRecord(orderId: string, asaasPaymentId: string, recorded: 'recorded' | 'already' | 'no-payment'): void {
    if (recorded === 'recorded') this.relay.wake();
    if (recorded === 'no-payment') {
      this.logger.error({ orderId, asaasPaymentId, msg: 'ALERTA: estorno feito, mas o pedido não tem registro de pagamento: nada gravado e nenhum e-mail' });
    }
  }
}

@Injectable()
export class RefundLatePaymentJob implements OnModuleInit {
  private readonly logger = new Logger('Estornos');

  constructor(
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    private readonly refund: RefundLatePaymentUseCase,
  ) {}

  onModuleInit(): void {
    const options: WorkOptions<RefundLatePaymentJobData> = {
      ...REFUND_RETRY,
      onExhausted: (data, error) =>
        this.logger.error({
          orderId: data.orderId,
          asaasPaymentId: data.asaasPaymentId,
          reason: data.reason,
          error: String(error),
          msg: 'ALERTA: o estorno não saiu depois de todas as tentativas; o comprador pagou e o dinheiro precisa ser devolvido à mão',
        }),
    };
    this.queue.work<RefundLatePaymentJobData>(REFUND_LATE_PAYMENT_QUEUE, (data) => this.refund.execute(data), options);
  }
}
