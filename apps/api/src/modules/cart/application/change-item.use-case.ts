import { Inject, Injectable } from '@nestjs/common';

import type { CartItem, CartOwner } from '../domain/cart.js';
import { assertQuantity, assertSellable, CartItemNotFoundError } from '../domain/cart-errors.js';
import { CART_REPOSITORY, type CartRepository } from './cart.repository.js';
import { lookupOf } from './resolve-cart.js';

// AC-142: mudar a quantidade e tirar um item, só no carrinho do próprio dono.
@Injectable()
export class ChangeItemUseCase {
  constructor(@Inject(CART_REPOSITORY) private readonly carts: CartRepository) {}

  async setQuantity(owner: CartOwner, itemId: string, quantity: number): Promise<CartItem> {
    const { cartId, item } = await this.ownedItem(owner, itemId);
    const variant = await this.carts.sellableVariant(item.variantId);
    assertSellable(variant);
    assertQuantity(quantity, variant.available);
    const saved = await this.carts.saveItem(cartId, item.variantId, quantity, variant.priceCents);
    await this.carts.touch(cartId);
    return saved;
  }

  async remove(owner: CartOwner, itemId: string): Promise<void> {
    const { cartId } = await this.ownedItem(owner, itemId);
    await this.carts.removeItem(cartId, itemId);
    await this.carts.touch(cartId);
  }

  /** O item, se estiver no carrinho de quem pede; o de outro carrinho é como se não existisse. */
  private async ownedItem(owner: CartOwner, itemId: string): Promise<{ cartId: string; item: CartItem }> {
    const lookup = lookupOf(owner);
    const cart = lookup ? await this.carts.find(lookup) : null;
    const item = cart ? await this.carts.findItem(cart.id, itemId) : null;
    if (!cart || !item) throw new CartItemNotFoundError();
    return { cartId: cart.id, item };
  }
}
