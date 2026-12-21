import { Logger, Module } from '@nestjs/common';

import { ENV } from '../../shared/config/config.module.js';
import type { Env } from '../../shared/config/env.js';
import { MAILER, type Mailer } from './application/mailer.port.js';
import { NOTIFICATION_REPOSITORY } from './application/notification.repository.js';
import { SendOrderEmailsUseCase } from './application/send-order-emails.use-case.js';
import { ConsoleMailer } from './infra/console.mailer.js';
import { PrismaNotificationRepository } from './infra/prisma-notification.repository.js';
import { ResendMailer } from './infra/resend.mailer.js';

/** AC-180: com a chave do Resend, envia de verdade; sem ela, só no log. */
export function mailerFor(env: Env): Mailer {
  if (env.RESEND_API_KEY) return new ResendMailer(env);
  if (env.NODE_ENV === 'production') new Logger('E-mails').warn('sem RESEND_API_KEY em produção: os e-mails do pedido vão só para o log');
  return new ConsoleMailer();
}

// E-mails transacionais (spec 09, feature confirmacao): consome os eventos do pedido da outbox.
@Module({
  providers: [
    SendOrderEmailsUseCase,
    { provide: NOTIFICATION_REPOSITORY, useClass: PrismaNotificationRepository },
    {
      provide: MAILER,
      inject: [ENV],
      useFactory: mailerFor,
    },
  ],
})
export class NotificationsModule {}
