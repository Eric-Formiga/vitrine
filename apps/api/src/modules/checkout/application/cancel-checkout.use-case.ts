import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';

import { JOB_QUEUE, type JobQueue, type WorkOptions } from '../../../shared/queue/job-queue.port.js';
import { PAYMENT_GATEWAY, type PaymentGateway } from '../../payments/application/payment-gateway.port.js';

export const CANCEL_CHECKOUT_QUEUE = 'checkout.cancel-checkout';

/** O que a fila leva: o pedido (para o log) e o Checkout a cancelar. */
export interface CancelCheckoutJobData {
  orderId: string;
  checkoutId: string;
}

/**
 * O Asaas fora do ar não pode ficar para sempre: 5 novas tentativas, a primeira em 30 s e dobrando (cerca de 15
 * minutos no total). O Checkout vence sozinho em 15 minutos, então tentar por mais tempo seria à toa.
 */
export const CANCEL_CHECKOUT_RETRY: WorkOptions = { retryLimit: 5, retryDelaySeconds: 30, retryBackoff: true };

// AC-167: cancela o Checkout de um pedido que expirou, para ninguém pagar numa página que já não vale. Num job
// próprio: a falha do Asaas não segura a expiração do pedido, e a fila tenta de novo (o erro sobe de propósito).
@Injectable()
export class CancelCheckoutUseCase {
  constructor(@Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway) {}

  async execute({ checkoutId }: CancelCheckoutJobData): Promise<void> {
    await this.gateway.cancelCheckout(checkoutId);
  }
}

@Injectable()
export class CancelCheckoutJob implements OnModuleInit {
  constructor(
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    private readonly cancel: CancelCheckoutUseCase,
  ) {}

  onModuleInit(): void {
    this.queue.work<CancelCheckoutJobData>(CANCEL_CHECKOUT_QUEUE, (data) => this.cancel.execute(data), CANCEL_CHECKOUT_RETRY);
  }
}
