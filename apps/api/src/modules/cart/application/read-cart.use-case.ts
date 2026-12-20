import { Inject, Injectable } from '@nestjs/common';

import type { Region } from '../../../shared/text/zip-region.js';
import type { CartOwner } from '../domain/cart.js';
import { type CartReview, reviewCart } from '../domain/cart-review.js';
import { quoteShipping, type ShippingQuote } from '../domain/shipping-quote.js';
import { CART_REPOSITORY, type CartRepository } from './cart.repository.js';
import { findCart } from './resolve-cart.js';

const EMPTY: CartReview = { groups: [], itemCount: 0, subtotalCents: 0, updates: [] };

/** O destino do frete, já validado: os 8 dígitos e a região (AC-148). */
export interface ShippingDestination {
  zipCode: string;
  region: Region;
}

export interface CartReading {
  review: CartReview;
  zipCode: string | null;
  /** Frete de cada loja (pelo id), quando há destino e a loja tem algo disponível. */
  shipping: Map<string, ShippingQuote>;
}

// AC-143 e AC-144: o carrinho com preço, estoque e situação de agora. Sem carrinho, ou com token
// desconhecido, o carrinho vazio, sem erro e sem criar nada.
@Injectable()
export class ReadCartUseCase {
  constructor(@Inject(CART_REPOSITORY) private readonly carts: CartRepository) {}

  async execute(owner: CartOwner, destination: ShippingDestination | null = null): Promise<CartReading> {
    const cart = await findCart(this.carts, owner);
    const review = cart ? reviewCart(await this.carts.lines(cart.id)) : EMPTY;
    if (cart) {
      if (review.updates.length > 0) await this.carts.applyReview(cart.id, review.updates);
      await this.carts.touch(cart.id);
    }
    return { review, zipCode: destination?.zipCode ?? null, shipping: await this.shippingFor(review, destination) };
  }

  /** AC-149: uma remessa por loja que tem algo disponível no carrinho. */
  private async shippingFor(review: CartReview, destination: ShippingDestination | null): Promise<Map<string, ShippingQuote>> {
    const groups = destination ? review.groups.filter((group) => group.subtotalCents > 0) : [];
    if (!destination || groups.length === 0) return new Map();
    const settings = await this.carts.shippingOf(groups.map((group) => group.store.id));
    return new Map(groups.map((g) => [g.store.id, quoteShipping(settings.get(g.store.id) ?? null, destination.region, g.subtotalCents)]));
  }
}
