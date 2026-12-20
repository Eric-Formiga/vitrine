import 'reflect-metadata';

import type { INestApplication, ModuleMetadata } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import type { DestinationStream } from 'pino';

import { AppModule } from './app.module.js';
import type { ClerkGateway } from './modules/identity/application/clerk-gateway.port.js';
import type { StorageGateway } from './modules/media/application/storage-gateway.port.js';
import type { PaymentGateway } from './modules/payments/application/payment-gateway.port.js';
import { loadEnv } from './shared/config/env.js';
import { setupOpenApi } from './shared/openapi/openapi.js';

export interface CreateAppOptions {
  /** Variáveis de ambiente; padrão: process.env. */
  env?: Record<string, string | undefined>;
  /** Destino dos logs; padrão: saída padrão. Os testes passam um coletor. */
  logStream?: DestinationStream;
  /** Módulos extras, usados pelos testes. */
  imports?: ModuleMetadata['imports'];
  /** Substitui a API do Clerk (usado pelos testes). */
  clerkGateway?: ClerkGateway;
  /** Substitui o Asaas (usado pelos testes). */
  paymentGateway?: PaymentGateway;
  /** Substitui o Supabase Storage (usado pelos testes). */
  storageGateway?: StorageGateway;
}

// Monta a aplicação com a mesma configuração no servidor (main.ts) e nos testes.
export async function createApp(options: CreateAppOptions = {}): Promise<INestApplication> {
  // Falha antes de montar qualquer coisa se a configuração estiver errada (AC-015).
  const env = loadEnv(options.env ?? process.env);

  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.forRoot({
      env,
      logStream: options.logStream,
      imports: options.imports,
      clerkGateway: options.clerkGateway,
      paymentGateway: options.paymentGateway,
      storageGateway: options.storageGateway,
    }),
    // rawBody: o webhook do Clerk confere a assinatura sobre o corpo exatamente como chegou.
    { bufferLogs: true, rawBody: true },
  );
  app.useLogger(app.get(Logger));

  // Atrás de um proxy (Railway), o IP de quem chamou vem do X-Forwarded-For, mas só se a
  // configuração disser quantos proxies são de confiança: sem isso qualquer um forjaria o IP.
  if (env.TRUST_PROXY_HOPS > 0) app.set('trust proxy', env.TRUST_PROXY_HOPS);

  // Health checks ficam fora da versão; o resto da API, sob /v1 (ASM-003).
  app.setGlobalPrefix('v1', { exclude: ['health/live', 'health/ready'] });
  app.enableShutdownHooks();
  // Contrato e documentação interativa em /docs (ADR-0008, AC-031).
  setupOpenApi(app);

  return app;
}
