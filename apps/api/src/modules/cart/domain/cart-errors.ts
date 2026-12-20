import { DomainError, RequestValidationError } from '../../../shared/errors/domain-error.js';
import { MAX_ITEMS, MAX_QUANTITY, quantityProblem, type SellableVariant } from './cart.js';

export class OutOfStockError extends DomainError {
  readonly code = 'OUT_OF_STOCK';
  override readonly status = 422;

  constructor(available: number) {
    super(`Só há ${available} disponível(is) desta variante.`, { available });
  }
}

/** Esgotada, de produto que não está à venda ou de loja que não está aprovada (AC-140). */
export class VariantUnavailableError extends DomainError {
  readonly code = 'VARIANT_UNAVAILABLE';
  override readonly status = 422;

  constructor() {
    super('Esta variante não está à venda agora.');
  }
}

export class CartFullError extends DomainError {
  readonly code = 'CART_FULL';
  override readonly status = 422;

  constructor() {
    super(`O carrinho já tem ${MAX_ITEMS} itens diferentes: tire algum para adicionar outro.`);
  }
}

/** RN-16: o vendedor não compra os próprios produtos (AC-141). */
export class OwnProductError extends DomainError {
  readonly code = 'OWN_PRODUCT';
  override readonly status = 422;

  constructor() {
    super('Este produto é da sua loja: não dá para comprá-lo.');
  }
}

export class CartItemNotFoundError extends DomainError {
  readonly code = 'CART_ITEM_NOT_FOUND';
  override readonly status = 404;

  constructor() {
    super('Item do carrinho não encontrado.');
  }
}

export function tooManyError(): RequestValidationError {
  return new RequestValidationError([{ field: 'quantity', message: `No máximo ${MAX_QUANTITY} unidades por item.` }]);
}

/** A variante existe, está à venda e tem algum disponível? (AC-140) */
export function assertSellable(variant: SellableVariant | null): asserts variant is SellableVariant {
  if (!variant || variant.available <= 0) throw new VariantUnavailableError();
}

/** A quantidade final do item vale? De 1 a 10 (400) e no máximo o disponível (422). */
export function assertQuantity(quantity: number, available: number): void {
  const problem = quantityProblem(quantity, available);
  if (problem === 'too-many') throw tooManyError();
  if (problem === 'out-of-stock') throw new OutOfStockError(available);
}
