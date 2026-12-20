import { DomainError } from '../errors/domain-error.js';

/** Pedidos demais do mesmo IP na janela (RNF-7): 429 com o tempo de espera em `retryAfterSeconds`. */
export class RateLimitedError extends DomainError {
  readonly code = 'RATE_LIMITED';
  override readonly status = 429;

  constructor(retryAfterSeconds: number) {
    super(`Muitos pedidos em pouco tempo. Tente de novo em ${retryAfterSeconds} segundo(s).`, { retryAfterSeconds });
  }
}
