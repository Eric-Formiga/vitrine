import { type DynamicModule, Module, type ModuleMetadata } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import type { DestinationStream } from 'pino';

import type { ClerkGateway } from './modules/identity/application/clerk-gateway.port.js';
import type { StorageGateway } from './modules/media/application/storage-gateway.port.js';
import type { PaymentGateway } from './modules/payments/application/payment-gateway.port.js';
import { AddressesModule } from './modules/addresses/addresses.module.js';
import { CartModule } from './modules/cart/cart.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { CheckoutModule } from './modules/checkout/checkout.module.js';
import { OutboxModule } from './shared/outbox/outbox.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { MediaModule } from './modules/media/media.module.js';
import { PaymentsModule } from './modules/payments/payments.module.js';
import { SearchModule } from './modules/search/search.module.js';
import { SellersModule } from './modules/sellers/sellers.module.js';
import { StorefrontCacheModule } from './modules/storefront-cache/storefront-cache.module.js';
import { AuditModule } from './shared/audit/audit.module.js';
import { ConfigModule } from './shared/config/config.module.js';
import type { Env } from './shared/config/env.js';
import { ProblemDetailsFilter } from './shared/errors/problem-details.filter.js';
import { HealthModule } from './shared/health/health.module.js';
import { loggerModule } from './shared/logging/logger.module.js';
import { PrismaModule } from './shared/prisma/prisma.module.js';
import { QueueModule } from './shared/queue/queue.module.js';
import { RateLimitModule } from './shared/rate-limit/rate-limit.module.js';

export interface AppModuleOptions {
  env: Env;
  logStream?: DestinationStream;
  imports?: ModuleMetadata['imports'];
  clerkGateway?: ClerkGateway;
  paymentGateway?: PaymentGateway;
  storageGateway?: StorageGateway;
}

@Module({})
export class AppModule {
  static forRoot({ env, logStream, imports = [], clerkGateway, paymentGateway, storageGateway }: AppModuleOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(env),
        loggerModule(env, logStream),
        PrismaModule,
        // Antes do IdentityModule: o limite roda antes do login e conta também os pedidos sem token.
        RateLimitModule,
        AuditModule,
        QueueModule,
        OutboxModule,
        StorefrontCacheModule,
        HealthModule,
        IdentityModule.forRoot({ clerkGateway }),
        MediaModule.forRoot({ storageGateway }),
        CatalogModule,
        CartModule,
        AddressesModule,
        CheckoutModule,
        NotificationsModule,
        SearchModule,
        PaymentsModule.forRoot({ paymentGateway }),
        SellersModule,
        ...imports,
      ],
      providers: [{ provide: APP_FILTER, useClass: ProblemDetailsFilter }],
    };
  }
}
