import { type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  normalizeIp,
  ThrottlerGuard,
  type ThrottlerLimitDetail,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import type { Request, Response } from 'express';

import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { RateLimitedError } from './rate-limited.error.js';
import { visitorIpFrom } from './visitor-ip.js';

// O guard do @nestjs/throttler com o jeito da Vitrine: cabeçalhos `RateLimit-*` (docs/API.md) no
// lugar de `X-RateLimit-*`, e o 429 no formato problem+json do projeto, com o `Retry-After`.
@Injectable()
export class RateLimitGuard extends ThrottlerGuard {
  protected override headerPrefix = 'RateLimit';

  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    reflector: Reflector,
    @Inject(ENV) private readonly env: Pick<Env, 'SITE_API_KEY'>,
  ) {
    super(options, storageService, reflector);
  }

  /**
   * De quem é o pedido: do visitante, se o site o repassou com o segredo certo (veja visitor-ip.ts);
   * senão, de quem chamou (req.ip, que só olha o X-Forwarded-For se TRUST_PROXY_HOPS mandar).
   */
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const { headers } = req as unknown as Pick<Request, 'headers'>;
    const visitor = visitorIpFrom(headers, this.env.SITE_API_KEY);
    return visitor === null ? super.getTracker(req) : normalizeIp(visitor, this.ipv6SubnetPrefix);
  }

  protected override async throwThrottlingException(context: ExecutionContext, { limit, timeToBlockExpire }: ThrottlerLimitDetail): Promise<void> {
    const res = context.switchToHttp().getResponse<Response>();
    // Pelo menos 1 segundo: "0" mandaria o cliente tentar de novo na hora.
    const retryAfter = Math.max(1, timeToBlockExpire);
    res.setHeader('Retry-After', String(retryAfter));
    res.setHeader(`${this.headerPrefix}-Limit`, String(limit));
    res.setHeader(`${this.headerPrefix}-Remaining`, '0');
    res.setHeader(`${this.headerPrefix}-Reset`, String(retryAfter));
    throw new RateLimitedError(retryAfter);
  }
}
