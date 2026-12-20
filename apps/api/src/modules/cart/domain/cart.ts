// Carrinho (feature carrinho, spec 04 H1 a H3): regras puras, sem Nest nem banco.

/** Máximo por item e de itens diferentes (spec 04 H3). */
export const MAX_QUANTITY = 10;
export const MAX_ITEMS = 50;

/** De quem é o carrinho: da conta, ou do visitante pelo token (ASM-045, ASM-049). */
export type CartOwner = { kind: 'user'; userId: string } | { kind: 'guest'; token: string | null };

export interface Cart {
  id: string;
  userId: string | null;
}

export interface CartItem {
  id: string;
  cartId: string;
  variantId: string;
  quantity: number;
  priceSeenCents: number;
}

/** A variante como o carrinho precisa dela, só se estiver à venda. */
export interface SellableVariant {
  id: string;
  sellerId: string;
  priceCents: number;
  /** Estoque menos o reservado. */
  available: number;
}

export type QuantityProblem = 'too-many' | 'out-of-stock';

/** A quantidade final de um item vale? (de 1 a 10, e no máximo o disponível) */
export function quantityProblem(quantity: number, available: number): QuantityProblem | null {
  if (quantity > MAX_QUANTITY) return 'too-many';
  if (quantity > available) return 'out-of-stock';
  return null;
}
