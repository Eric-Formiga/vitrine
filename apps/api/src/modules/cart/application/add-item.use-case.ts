import { Inject, Injectable } from '@nestjs/common';

import { type CartItem, type CartOwner, MAX_ITEMS, type SellableVariant } from '../domain/cart.js';
import { assertQuantity, assertSellable, CartFullError, OwnProductError } from '../domain/cart-errors.js';
import { CART_REPOSITORY, type CartRepository, SELLER_OF_USER, type SellerOfUser } from './cart.repository.js';
import { ensureCart } from './resolve-cart.js';

export interface AddItemResult {
  item: CartItem;
  itemCount: number;
  /** Só quando o carrinho de visitante acabou de nascer. */
  cartToken?: string;
}

// AC-139 a AC-141: adicionar soma a mesma variante, com as regras de quantidade e de "à venda".
@Injectable()
export class AddItemUseCase {
  constructor(
    @Inject(CART_REPOSITORY) private readonly carts: CartRepository,
    @Inject(SELLER_OF_USER) private readonly sellers: SellerOfUser,
  ) {}

  async execute(owner: CartOwner, variantId: string, quantity: number): Promise<AddItemResult> {
    const variant = await this.carts.sellableVariant(variantId);
    assertSellable(variant);
    await this.assertNotOwnProduct(owner, variant);

    const { cart, newToken } = await ensureCart(this.carts, owner);
    const existing = await this.carts.findItemByVariant(cart.id, variantId);
    const total = (existing?.quantity ?? 0) + quantity;
    assertQuantity(total, variant.available);
    if (!existing && (await this.carts.countItems(cart.id)) >= MAX_ITEMS) throw new CartFullError();

    const item = await this.carts.saveItem(cart.id, variantId, total, variant.priceCents);
    await this.carts.touch(cart.id);
    const itemCount = await this.carts.countItems(cart.id);
    return newToken ? { item, itemCount, cartToken: newToken } : { item, itemCount };
  }

  /** RN-16: o vendedor não compra da própria loja (AC-141). */
  private async assertNotOwnProduct(owner: CartOwner, variant: SellableVariant): Promise<void> {
    if (owner.kind !== 'user') return;
    if ((await this.sellers.sellerIdOf(owner.userId)) === variant.sellerId) throw new OwnProductError();
  }
}
