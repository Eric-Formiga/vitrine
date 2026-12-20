import type { Cart, CartItem, SellableVariant } from '../domain/cart.js';
import type { CartLine, CartReview } from '../domain/cart-review.js';
import type { StoreShipping } from '../domain/shipping-quote.js';

/** Onde achar o carrinho: pela conta ou pelo hash do token do visitante. */
export type CartLookup = { userId: string } | { tokenHash: string };

// Porta: os casos de uso dependem disto, não do Prisma.
export interface CartRepository {
  find(lookup: CartLookup): Promise<Cart | null>;
  /** Cria vazio. Para a conta, se outro pedido criou ao mesmo tempo, devolve o que existe. */
  create(lookup: CartLookup): Promise<Cart>;
  /** Marca o uso (a limpeza de visitantes conta 30 dias a partir daqui, AC-145). */
  touch(cartId: string): Promise<void>;
  /** A variante só se estiver à venda (produto ativo, loja aprovada, variante na grade). */
  sellableVariant(variantId: string): Promise<SellableVariant | null>;
  findItem(cartId: string, itemId: string): Promise<CartItem | null>;
  findItemByVariant(cartId: string, variantId: string): Promise<CartItem | null>;
  countItems(cartId: string): Promise<number>;
  /**
   * Soma `quantity` ao item da variante (ou o cria), com o carrinho travado: dois "adicionar" ao
   * mesmo tempo não se perdem, e o limite de itens não fura. `check` recebe a quantidade que o
   * item já tem e quantos itens o carrinho tem, e lança se a soma não vale.
   */
  addToItem(
    cartId: string,
    variantId: string,
    quantity: number,
    priceSeenCents: number,
    check: (current: number, itemCount: number) => void,
  ): Promise<CartItem>;
  /** Cria o item ou troca a quantidade, gravando o preço visto agora. */
  saveItem(cartId: string, variantId: string, quantity: number, priceSeenCents: number): Promise<CartItem>;
  removeItem(cartId: string, itemId: string): Promise<boolean>;
  /** Os itens com o estado de agora da variante, do produto e da loja (AC-143). */
  lines(cartId: string): Promise<CartLine[]>;
  /** Grava as quantidades ajustadas e os preços vistos pela leitura (ASM-046). */
  applyReview(cartId: string, updates: CartReview['updates']): Promise<void>;
  /**
   * Junta o carrinho do visitante ao da conta, numa transação (AC-146): soma por variante,
   * limitado ao disponível e ao máximo por item; deixa de fora o que não está à venda e o que é
   * da loja `ownSellerId` (RN-16); apaga o do visitante. Sem carrinho na conta, o do visitante
   * passa a ser o dela.
   */
  merge(userId: string, guestTokenHash: string, ownSellerId: string | null): Promise<void>;
  /** A tabela de frete de cada loja que a tem (feature vendedores); a que falta não vem. */
  shippingOf(sellerIds: readonly string[]): Promise<Map<string, StoreShipping>>;
  /** Apaga os carrinhos de visitante sem uso desde `before` (AC-145); devolve quantos. */
  deleteGuestCartsUnusedSince(before: Date): Promise<number>;
}

export const CART_REPOSITORY = Symbol('CART_REPOSITORY');

/** O vendedor dono de uma conta, se houver (RN-16). */
export interface SellerOfUser {
  sellerIdOf(userId: string): Promise<string | null>;
}

export const SELLER_OF_USER = Symbol('SELLER_OF_USER');
