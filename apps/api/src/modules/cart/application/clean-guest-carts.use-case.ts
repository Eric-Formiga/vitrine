import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';

import { JOB_QUEUE, type JobQueue } from '../../../shared/queue/job-queue.port.js';
import { CART_REPOSITORY, type CartRepository } from './cart.repository.js';

/** Carrinho de visitante esquecido há mais que isto é apagado (AC-145, cookie de 30 dias). */
export const GUEST_CART_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const CLEAN_GUEST_CARTS_QUEUE = 'cart.clean-guest-carts';
/** Todo dia às 4h (fuso de São Paulo, como as outras filas). */
export const CLEAN_GUEST_CARTS_CRON = '0 4 * * *';

// AC-145: apaga os carrinhos de visitante sem uso há mais de 30 dias. Carrinho de conta, nunca.
@Injectable()
export class CleanGuestCartsUseCase {
  constructor(@Inject(CART_REPOSITORY) private readonly carts: CartRepository) {}

  execute(now = new Date()): Promise<number> {
    return this.carts.deleteGuestCartsUnusedSince(new Date(now.getTime() - GUEST_CART_TTL_MS));
  }
}

@Injectable()
export class CleanGuestCartsJob implements OnModuleInit {
  constructor(
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    private readonly cleanup: CleanGuestCartsUseCase,
  ) {}

  onModuleInit(): void {
    this.queue.work(CLEAN_GUEST_CARTS_QUEUE, async () => {
      await this.cleanup.execute();
    });
    this.queue.schedule(CLEAN_GUEST_CARTS_QUEUE, CLEAN_GUEST_CARTS_CRON);
  }
}
