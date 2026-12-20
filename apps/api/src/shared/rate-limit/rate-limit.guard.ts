import { type ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerLimitDetail } from '@nestjs/throttler';
import type { Response } from 'express';

import { RateLimitedError } from './rate-limited.error.js';

// O guard do @nestjs/throttler com o jeito da Vitrine: cabeçalhos `RateLimit-*` (docs/API.md) no
// lugar de `X-RateLimit-*`, e o 429 no formato problem+json do projeto, com o `Retry-After`.
@Injectable()
export class RateLimitGuard extends ThrottlerGuard {
  protected override headerPrefix = 'RateLimit';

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
