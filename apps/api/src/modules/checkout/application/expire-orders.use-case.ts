import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { OutboxRelay } from '../../../shared/outbox/outbox-relay.js';
import { JOB_QUEUE, type JobQueue } from '../../../shared/queue/job-queue.port.js';
import { CANCEL_CHECKOUT_QUEUE, type CancelCheckoutJobData } from './cancel-checkout.use-case.js';
import { type ExpiredOrder, ORDER_REPOSITORY, type OrderRepository } from './order.repository.js';

export const EXPIRE_ORDERS_QUEUE = 'checkout.expire-orders';
/** A cada minuto (fuso de São Paulo, como as outras filas). */
export const EXPIRE_ORDERS_CRON = '* * * * *';
/** Quantos pedidos vencidos uma rodada trata; se sobrar, a rodada seguinte, um minuto depois, continua. */
export const EXPIRE_ORDERS_BATCH = 100;

/**
 * Manda cancelar, num job próprio, o Checkout de cada pedido que deixou de valer. Nunca lança: se a fila falhar,
 * o Checkout ainda vence sozinho no Asaas (15 minutos), e o pedido já expirou.
 */
export async function enqueueCheckoutCancellations(queue: JobQueue, expired: readonly ExpiredOrder[], logger: Logger): Promise<void> {
  for (const { orderId, checkoutId } of expired) {
    if (!checkoutId) continue;
    const data: CancelCheckoutJobData = { orderId, checkoutId };
    await queue.send(CANCEL_CHECKOUT_QUEUE, data).catch((error: unknown) => {
      logger.error(`Não foi possível enfileirar o cancelamento do Checkout do pedido ${orderId}: ${String(error)}`);
    });
  }
}

// AC-167, AC-168: expira os pedidos cuja reserva venceu sem pagamento e devolve o estoque à vitrine. Cada pedido
// numa transação própria: quem perde a corrida com um pagamento não faz nada, e um que falhe não segura os outros.
@Injectable()
export class ExpireOrdersUseCase {
  private readonly logger = new Logger(ExpireOrdersUseCase.name);

  constructor(
    @Inject(ORDER_REPOSITORY) private readonly orders: OrderRepository,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    private readonly relay: OutboxRelay,
  ) {}

  /** Devolve quantos pedidos expiraram nesta rodada. */
  async execute(): Promise<number> {
    const expired: ExpiredOrder[] = [];
    for (const orderId of await this.orders.dueForExpiration(EXPIRE_ORDERS_BATCH)) {
      const done = await this.expireOne(orderId);
      if (done) expired.push(done);
    }
    // Depois dos commits: os fatos "pedido expirou" já estão na outbox, o relay os publica agora.
    if (expired.length > 0) this.relay.wake();
    await enqueueCheckoutCancellations(this.queue, expired, this.logger);
    return expired.length;
  }

  private async expireOne(orderId: string): Promise<ExpiredOrder | null> {
    try {
      return await this.orders.expire(orderId);
    } catch (error) {
      this.logger.error(`Não foi possível expirar o pedido ${orderId}: ${String(error)}`);
      return null;
    }
  }
}

@Injectable()
export class ExpireOrdersJob implements OnModuleInit {
  constructor(
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    private readonly expiration: ExpireOrdersUseCase,
  ) {}

  onModuleInit(): void {
    this.queue.work(EXPIRE_ORDERS_QUEUE, async () => {
      await this.expiration.execute();
    });
    this.queue.schedule(EXPIRE_ORDERS_QUEUE, EXPIRE_ORDERS_CRON);
  }
}
