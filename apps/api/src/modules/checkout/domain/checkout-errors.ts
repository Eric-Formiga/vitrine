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

/** AC-162: a mesma chave, com outro corpo: quase certamente um erro de quem chama, e nunca é executado. */
export class IdempotencyConflictError extends DomainError {
  readonly code = 'IDEMPOTENCY_CONFLICT';
  override readonly status = 422;

  constructor() {
    super('Esta Idempotency-Key já foi usada com outro pedido. Use uma chave nova para um pedido diferente.');
  }
}

/** A mesma chave ainda está sendo processada por outra requisição e não terminou a tempo: tente de novo. */
export class RequestInProgressError extends DomainError {
  readonly code = 'REQUEST_IN_PROGRESS';
  override readonly status = 409;

  constructor() {
    super('Este pedido ainda está sendo processado. Aguarde um instante e tente de novo, com a mesma chave.');
  }
}

/** AC-164: o Asaas não criou o Checkout. O pedido não segue (fica PAYMENT_FAILED, com as reservas soltas) e dá para tentar de novo. */
export class PaymentProviderUnavailableError extends DomainError {
  readonly code = 'PAYMENT_PROVIDER_UNAVAILABLE';
  override readonly status = 502;

  constructor() {
    super('Não foi possível abrir a página de pagamento agora. Seu carrinho continua como estava: tente de novo em instantes.');
  }
}

/** O pedido não existe ou é de outra pessoa: para quem pergunta, os dois são "isto não existe". */
export class OrderNotFoundError extends DomainError {
  readonly code = 'ORDER_NOT_FOUND';
  override readonly status = 404;

  constructor() {
    super('Pedido não encontrado.');
  }
}
