import { Injectable } from '@nestjs/common';

import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import { ACTIVE_VARIANT, VISIBLE_PRODUCT } from '../../../shared/storefront/for-sale.js';
import type { CartLookup, CartRepository, SellerOfUser } from '../application/cart.repository.js';
import type { Cart, CartItem, SellableVariant } from '../domain/cart.js';

const ITEM = { id: true, cartId: true, variantId: true, quantity: true, priceSeenCents: true } as const;

@Injectable()
export class PrismaCartRepository implements CartRepository {
  constructor(private readonly prisma: PrismaService) {}

  find(lookup: CartLookup): Promise<Cart | null> {
    return this.prisma.cart.findUnique({ where: lookup as Prisma.CartWhereUniqueInput, select: { id: true, userId: true } });
  }

  async create(lookup: CartLookup): Promise<Cart> {
    try {
      return await this.prisma.cart.create({ data: lookup, select: { id: true, userId: true } });
    } catch (error) {
      // Dois pedidos da mesma conta ao mesmo tempo: o índice único deixa um só; o outro usa o dele.
      const taken = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && 'userId' in lookup;
      if (!taken) throw error;
      return this.prisma.cart.findUniqueOrThrow({ where: { userId: lookup.userId }, select: { id: true, userId: true } });
    }
  }

  async touch(cartId: string): Promise<void> {
    await this.prisma.cart.update({ where: { id: cartId }, data: { lastUsedAt: new Date() } });
  }

  async sellableVariant(variantId: string): Promise<SellableVariant | null> {
    const [row] = await this.prisma.$queryRaw<SellableVariant[]>`
      SELECT v.id, v.seller_id AS "sellerId", v.price_cents AS "priceCents", (v.stock - v.reserved)::int AS available
      FROM product_variants v
      JOIN products p ON p.id = v.product_id
      JOIN sellers s ON s.id = p.seller_id
      WHERE v.id = ${variantId}::uuid AND ${ACTIVE_VARIANT} AND ${VISIBLE_PRODUCT}`;
    return row ?? null;
  }

  findItem(cartId: string, itemId: string): Promise<CartItem | null> {
    return this.prisma.cartItem.findFirst({ where: { id: itemId, cartId }, select: ITEM });
  }

  findItemByVariant(cartId: string, variantId: string): Promise<CartItem | null> {
    return this.prisma.cartItem.findUnique({ where: { cartId_variantId: { cartId, variantId } }, select: ITEM });
  }

  countItems(cartId: string): Promise<number> {
    return this.prisma.cartItem.count({ where: { cartId } });
  }

  addToItem(
    cartId: string,
    variantId: string,
    quantity: number,
    priceSeenCents: number,
    check: (current: number, itemCount: number) => void,
  ): Promise<CartItem> {
    return this.prisma.$transaction(async (tx) => {
      // Um "adicionar" por vez em cada carrinho: o segundo espera e já lê o que o primeiro gravou.
      await tx.$executeRaw`SELECT 1 FROM carts WHERE id = ${cartId}::uuid FOR UPDATE`;
      const existing = await tx.cartItem.findUnique({ where: { cartId_variantId: { cartId, variantId } }, select: { quantity: true } });
      const current = existing?.quantity ?? 0;
      check(current, await tx.cartItem.count({ where: { cartId } }));
      return tx.cartItem.upsert({
        where: { cartId_variantId: { cartId, variantId } },
        create: { cartId, variantId, quantity, priceSeenCents },
        update: { quantity: current + quantity, priceSeenCents },
        select: ITEM,
      });
    });
  }

  saveItem(cartId: string, variantId: string, quantity: number, priceSeenCents: number): Promise<CartItem> {
    return this.prisma.cartItem.upsert({
      where: { cartId_variantId: { cartId, variantId } },
      create: { cartId, variantId, quantity, priceSeenCents },
      update: { quantity, priceSeenCents },
      select: ITEM,
    });
  }

  async removeItem(cartId: string, itemId: string): Promise<boolean> {
    return (await this.prisma.cartItem.deleteMany({ where: { id: itemId, cartId } })).count > 0;
  }
}

// Só o id da loja da conta, sem o resto da loja (documento, chave Pix): é o que o RN-16 precisa.
@Injectable()
export class PrismaSellerOfUser implements SellerOfUser {
  constructor(private readonly prisma: PrismaService) {}

  async sellerIdOf(userId: string): Promise<string | null> {
    return (await this.prisma.seller.findUnique({ where: { userId }, select: { id: true } }))?.id ?? null;
  }
}
