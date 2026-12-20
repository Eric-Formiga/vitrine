import { Inject, Injectable } from '@nestjs/common';

import type { CartOwner } from '../domain/cart.js';
import { type CartReview, reviewCart } from '../domain/cart-review.js';
import { CART_REPOSITORY, type CartRepository } from './cart.repository.js';
import { findCart } from './resolve-cart.js';

const EMPTY: CartReview = { groups: [], itemCount: 0, subtotalCents: 0, updates: [] };

// AC-143 e AC-144: o carrinho com preço, estoque e situação de agora. Sem carrinho, ou com token
// desconhecido, o carrinho vazio, sem erro e sem criar nada.
@Injectable()
export class ReadCartUseCase {
  constructor(@Inject(CART_REPOSITORY) private readonly carts: CartRepository) {}

  async execute(owner: CartOwner): Promise<CartReview> {
    const cart = await findCart(this.carts, owner);
    if (!cart) return EMPTY;
    const review = reviewCart(await this.carts.lines(cart.id));
    if (review.updates.length > 0) await this.carts.applyReview(cart.id, review.updates);
    await this.carts.touch(cart.id);
    return review;
  }
}
