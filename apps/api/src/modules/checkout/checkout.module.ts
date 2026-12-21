import { Module } from '@nestjs/common';

import { ENV } from '../../shared/config/config.module.js';
import type { Env } from '../../shared/config/env.js';
import { CHECKOUT_READER, CHECKOUT_SITE_URL, IDEMPOTENCY_STORE, ORDER_REPOSITORY } from './application/order.repository.js';
import { CancelCheckoutJob, CancelCheckoutUseCase } from './application/cancel-checkout.use-case.js';
import { ExpireOrdersJob, ExpireOrdersUseCase } from './application/expire-orders.use-case.js';
import { ConfirmPaymentUseCase } from './application/confirm-payment.use-case.js';
import { OrderStatusUseCase } from './application/order-status.use-case.js';
import { PAYMENT_CONFIRMATION_REPOSITORY } from './application/payment-confirmation.repository.js';
import { RefundLatePaymentJob, RefundLatePaymentUseCase } from './application/refund-late-payment.use-case.js';
import { StartCheckoutUseCase } from './application/start-checkout.use-case.js';
import { CheckoutController } from './http/checkout.controller.js';
import { PrismaCheckoutReader, PrismaIdempotencyStore, PrismaOrderRepository } from './infra/prisma-order.repository.js';
import { PrismaPaymentConfirmationRepository } from './infra/prisma-payment-confirmation.repository.js';

/** Sem `SITE_URL`, só o desenvolvimento tem para onde devolver o comprador; em produção, falta configurar. */
function siteUrlOf(env: Env): string | null {
  if (env.SITE_URL) return env.SITE_URL.replace(/\/+$/, '');
  return env.NODE_ENV === 'production' ? null : 'http://localhost:3000';
}

// Checkout (feature checkout, spec 04 H4): pedido, sub-pedidos, reserva de estoque e o Checkout
// hospedado do Asaas, pela porta PaymentGateway (global, do PaymentsModule).
@Module({
  controllers: [CheckoutController],
  providers: [
    StartCheckoutUseCase,
    OrderStatusUseCase,
    ExpireOrdersUseCase,
    ExpireOrdersJob,
    CancelCheckoutUseCase,
    CancelCheckoutJob,
    RefundLatePaymentUseCase,
    RefundLatePaymentJob,
    ConfirmPaymentUseCase,
    { provide: PAYMENT_CONFIRMATION_REPOSITORY, useClass: PrismaPaymentConfirmationRepository },
    { provide: CHECKOUT_READER, useClass: PrismaCheckoutReader },
    { provide: ORDER_REPOSITORY, useClass: PrismaOrderRepository },
    { provide: IDEMPOTENCY_STORE, useClass: PrismaIdempotencyStore },
    { provide: CHECKOUT_SITE_URL, inject: [ENV], useFactory: siteUrlOf },
  ],
})
export class CheckoutModule {}
