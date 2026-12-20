import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';

import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { RateLimitGuard } from './rate-limit.guard.js';

/** A janela do limite: um minuto. */
export const RATE_LIMIT_WINDOW_MS = 60_000;

// Limite de pedidos por IP em toda a API (RNF-7, ARCHITECTURE §9), com o armazenamento em memória
// do @nestjs/throttler: serve a instância única da demonstração. Para escalar para mais de uma
// instância, o contador precisa ir para um armazenamento compartilhado (ex.: Redis).
//
// - Um contador só por IP (não um por rota): a chave não leva a rota.
// - Janela deslizante (blockDuration 0): passou do limite, o IP espera só até a vaga mais antiga
//   vencer, em vez de ficar bloqueado por mais um minuto.
// - Este módulo vem antes do IdentityModule no AppModule: o guard global roda antes do de login,
//   então pedidos sem token (401) também contam.
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        throttlers: [{ name: 'default', ttl: RATE_LIMIT_WINDOW_MS, limit: env.RATE_LIMIT_PER_MINUTE, blockDuration: 0 }],
        generateKey: (_context, tracker, name) => `${name}:${tracker}`,
      }),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: RateLimitGuard }],
})
export class RateLimitModule {}
