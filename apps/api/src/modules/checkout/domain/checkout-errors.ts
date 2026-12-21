import { DomainError } from '../../../shared/errors/domain-error.js';

/** Uma loja do carrinho, como a resposta de erro a mostra. */
export interface StoreRef {
  id: string;
  slug: string;
  name: string;
}

export class CartEmptyError extends DomainError {
  readonly code = 'CART_EMPTY';
  override readonly status = 422;

  constructor() {
    super('Seu carrinho está vazio.');
  }
}

export interface PriceChange {
  variantId: string;
  title: string;
  fromCents: number;
  toCents: number;
}

/** ASM-050: o preço de agora difere do que o carrinho mostrou por último. A próxima leitura do carrinho traz o aviso. */
export class PriceChangedError extends DomainError {
  readonly code = 'PRICE_CHANGED';
  override readonly status = 409;

  constructor(items: PriceChange[]) {
    super('O preço de algum item mudou. Confira o carrinho e tente de novo.', { items });
  }
}

export interface ShortItem {
  variantId: string;
  title: string;
  requested: number;
  available: number;
}

/** Pedem mais unidades do que há livres (AC-160, AC-161). */
export class InsufficientStockError extends DomainError {
  readonly code = 'OUT_OF_STOCK';
  override readonly status = 409;

  constructor(items: ShortItem[]) {
    super('Não há estoque para algum item do carrinho.', { items });
  }
}

export interface UnavailableItem {
  variantId: string;
  title: string;
}

/** Produto fora de venda, loja suspensa ou variante que saiu da grade. */
export class ItemUnavailableError extends DomainError {
  readonly code = 'ITEM_UNAVAILABLE';
  override readonly status = 409;

  constructor(items: UnavailableItem[]) {
    super('Algum item do carrinho não está mais à venda.', { items });
  }
}

/** Loja sem frete configurado: a compra recusa e diz qual loja (Q-026). */
export class ShippingUnavailableError extends DomainError {
  readonly code = 'SHIPPING_UNAVAILABLE';
  override readonly status = 422;

  constructor(stores: StoreRef[]) {
    super(`Sem frete para o seu CEP em: ${stores.map((s) => s.name).join(', ')}. Tire os itens dessa loja para continuar.`, { stores });
  }
}
