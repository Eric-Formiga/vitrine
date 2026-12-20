import { DomainError } from '../../../shared/errors/domain-error.js';

/** O endereço não existe ou é de outra pessoa: para quem chama, os dois são "isto não existe". */
export class AddressNotFoundError extends DomainError {
  readonly code = 'ADDRESS_NOT_FOUND';
  override readonly status = 404;

  constructor() {
    super('Endereço não encontrado.');
  }
}

/** Já são `limit` endereços (o máximo por pessoa): para guardar outro, apague um. */
export class AddressLimitError extends DomainError {
  readonly code = 'ADDRESS_LIMIT';
  override readonly status = 422;

  constructor(limit: number) {
    super(`Você já tem ${limit} endereços salvos. Apague um para guardar outro.`, { limit });
  }
}
