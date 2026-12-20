import { type Cart, type CartOwner } from '../domain/cart.js';
import { hashCartToken, isCartTokenFormat, newCartToken } from '../domain/cart-token.js';
import type { CartLookup, CartRepository } from './cart.repository.js';

/** Onde procurar o carrinho do dono; nulo para visitante sem token válido. */
export function lookupOf(owner: CartOwner): CartLookup | null {
  if (owner.kind === 'user') return { userId: owner.userId };
  return owner.token && isCartTokenFormat(owner.token) ? { tokenHash: hashCartToken(owner.token) } : null;
}

/**
 * O carrinho do dono, criado se faltar. Visitante sem token, ou com token desconhecido, ganha
 * um carrinho novo; o token só é devolvido nesse caso (ASM-045).
 */
export async function findCart(carts: CartRepository, owner: CartOwner): Promise<Cart | null> {
  const lookup = lookupOf(owner);
  return lookup ? carts.find(lookup) : null;
}

export async function ensureCart(carts: CartRepository, owner: CartOwner): Promise<{ cart: Cart; newToken?: string }> {
  const found = await findCart(carts, owner);
  if (found) return { cart: found };
  if (owner.kind === 'user') return { cart: await carts.create({ userId: owner.userId }) };
  const { token, hash } = newCartToken();
  return { cart: await carts.create({ tokenHash: hash }), newToken: token };
}
