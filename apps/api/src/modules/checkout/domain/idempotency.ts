// Idempotência do checkout (feature checkout, AC-162, ASM-053): a mesma chave nunca cobra duas
// vezes. Regras puras: o formato da chave, o hash do corpo e os prazos.
import { createHash } from 'node:crypto';

import { RequestValidationError } from '../../../shared/errors/domain-error.js';

/** A chave vale por 24 horas, contadas do primeiro uso. */
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
/** Chave em andamento há mais do que isto foi abandonada (o servidor caiu no meio): pode ser retomada. */
export const IDEMPOTENCY_STALE_MS = 2 * 60 * 1000;
/** Quanto a repetição espera o primeiro pedido terminar antes de desistir (409 REQUEST_IN_PROGRESS). */
export const IDEMPOTENCY_WAIT_MS = 15_000;
export const IDEMPOTENCY_POLL_MS = 100;

const KEY_MAX = 255;
/** Só caracteres visíveis: sem espaço, sem controle (o cabeçalho com dois valores vira "a, b" e cai aqui). */
const KEY_FORMAT = /^[\x21-\x7e]+$/;

const keyError = (message: string) => new RequestValidationError([{ field: 'Idempotency-Key', message }]);

/** O cabeçalho `Idempotency-Key`, obrigatório: 1 a 255 caracteres visíveis (400 sem ele ou com outro formato). */
export function parseIdempotencyKey(raw: string | undefined): string {
  if (raw === undefined || raw === '') throw keyError('Envie o cabeçalho Idempotency-Key, com um valor único por tentativa de compra (ex.: um UUID).');
  if (raw.length > KEY_MAX) throw keyError(`Use no máximo ${KEY_MAX} caracteres.`);
  if (!KEY_FORMAT.test(raw)) throw keyError('Use só caracteres visíveis, sem espaços.');
  return raw;
}

/** O que a pessoa pediu, como a chave a enxerga (o corpo já validado; maiúsculas do UUID não contam). */
export function requestHashOf(body: { addressId: string }): string {
  return createHash('sha256').update(JSON.stringify({ addressId: body.addressId.toLowerCase() })).digest('hex');
}
