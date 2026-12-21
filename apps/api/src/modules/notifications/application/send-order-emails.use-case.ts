import { createHash } from 'node:crypto';

import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { type Email, latePaymentRefundedEmail, orderExpiredEmail, orderPaidBuyerEmail, orderPaidSellerEmail } from '@vitrine/emails';

import { eventQueue, type OrderEventMessage, type OrderEventType } from '../../../shared/outbox/order-events.js';
import { JOB_QUEUE, type JobQueue } from '../../../shared/queue/job-queue.port.js';
import { MAILER, type Mailer } from './mailer.port.js';
import { NOTIFICATION_REPOSITORY, type NotificationRepository } from './notification.repository.js';

/** Um e-mail pronto para sair: o modelo, o destinatário e a função que o desenha. */
interface Delivery {
  template: string;
  to: string;
  render: () => Promise<Email>;
}

/** AC-179: até 5 novas tentativas, com espera crescente a partir de 30 s. */
/**
 * `notification:{evento}:{modelo}:{sha256 do e-mail}`. O e-mail não entra em texto: a tabela
 * guarda as chaves para sempre, e a conta excluída (LGPD) não pode deixar o endereço para trás.
 */
export function notificationKey(eventId: string, template: string, to: string): string {
  const recipient = createHash('sha256').update(to.trim().toLowerCase()).digest('hex');
  return `notification:${eventId}:${template}:${recipient}`;
}

export const EMAIL_RETRY = { retryLimit: 5, retryDelaySeconds: 30, retryBackoff: true } as const;

// Os e-mails do pedido (feature confirmacao, AC-178 a AC-180): cada evento da outbox vira os
// e-mails dele. O evento pode chegar mais de uma vez (a outbox entrega "pelo menos uma vez"):
// a chave de cada e-mail é gravada antes do envio, e o que já saiu não sai de novo.
@Injectable()
export class SendOrderEmailsUseCase implements OnModuleInit {
  private readonly logger = new Logger('E-mails');

  constructor(
    @Inject(NOTIFICATION_REPOSITORY) private readonly notifications: NotificationRepository,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
  ) {}

  onModuleInit(): void {
    for (const type of ['OrderPaid', 'OrderExpired', 'LatePaymentRefunded'] as const) {
      this.queue.work<OrderEventMessage>(eventQueue(type), (message) => this.execute(type, message), EMAIL_RETRY);
    }
  }

  async execute(type: OrderEventType, { eventId, orderId }: OrderEventMessage): Promise<void> {
    const deliveries = await this.deliveriesFor(type, orderId);
    if (deliveries.length === 0) this.logger.warn({ eventId, type, msg: 'pedido do evento não encontrado: nenhum e-mail' });
    // Um a um: se um falhar, a nova tentativa pula os que já saíram.
    for (const delivery of deliveries) await this.deliver(eventId, delivery);
  }

  private async deliver(eventId: string, { template, to, render }: Delivery): Promise<void> {
    const key = notificationKey(eventId, template, to);
    if (!(await this.notifications.claim(key, template))) return;
    const email = await render();
    await this.mailer.send({ to, ...email, idempotencyKey: createHash('sha256').update(key).digest('hex') });
    await this.notifications.markSent(key);
  }

  private async deliveriesFor(type: OrderEventType, orderId: string): Promise<Delivery[]> {
    if (type === 'OrderPaid') return this.orderPaid(orderId);
    if (type === 'OrderExpired') {
      const buyer = await this.notifications.orderExpired(orderId);
      return buyer ? [{ template: 'order-expired', to: buyer.email, render: () => orderExpiredEmail(buyer.data) }] : [];
    }
    const buyer = await this.notifications.latePaymentRefunded(orderId);
    return buyer ? [{ template: 'late-payment-refunded', to: buyer.email, render: () => latePaymentRefundedEmail(buyer.data) }] : [];
  }

  /** AC-178: 1 e-mail para o comprador e 1 para cada loja. */
  private async orderPaid(orderId: string): Promise<Delivery[]> {
    const messages = await this.notifications.orderPaid(orderId);
    if (!messages) return [];
    const { buyer, sellers } = messages;
    return [
      ...(buyer ? [{ template: 'order-paid-buyer', to: buyer.email, render: () => orderPaidBuyerEmail(buyer.data) }] : []),
      ...sellers.map((seller) => ({ template: 'order-paid-seller', to: seller.email, render: () => orderPaidSellerEmail(seller.data) })),
    ];
  }
}
