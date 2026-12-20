import { Injectable } from '@nestjs/common';

import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import { ACTIVE_VARIANT, VISIBLE_PRODUCT } from '../../../shared/storefront/for-sale.js';

type Tx = Prisma.TransactionClient;

interface LineRow extends Omit<CartLine, 'store'> {
  store_id: string;
  store_slug: string;
  store_name: string;
}
import type { CartLookup, CartRepository, SellerOfUser } from '../application/cart.repository.js';
import { type Cart, type CartItem, MAX_ITEMS, MAX_QUANTITY, type SellableVariant } from '../domain/cart.js';
import type { CartLine, CartReview } from '../domain/cart-review.js';
import type { StoreShipping } from '../domain/shipping-quote.js';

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

  async lines(cartId: string): Promise<CartLine[]> {
    // "À venda" do mesmo arquivo da vitrine; aqui ele vira uma coluna, para o item indisponível
    // continuar aparecendo no carrinho, marcado (AC-144).
    const rows = await this.prisma.$queryRaw<LineRow[]>`
      SELECT ci.id AS "itemId", v.id AS "variantId", p.slug AS "productSlug", p.title, cover.path AS "coverPath",
             v.size, v.color, v.price_cents AS "priceCents", v.compare_at_cents AS "compareAtCents",
             ci.price_seen_cents AS "priceSeenCents", ci.quantity, (v.stock - v.reserved)::int AS free,
             (${ACTIVE_VARIANT} AND ${VISIBLE_PRODUCT}) AS sellable, ci.added_at AS "addedAt",
             s.id AS store_id, s.slug AS store_slug, s.store_name
      FROM cart_items ci
      JOIN product_variants v ON v.id = ci.variant_id
      JOIN products p ON p.id = v.product_id
      JOIN sellers s ON s.id = p.seller_id
      LEFT JOIN product_images cover ON cover.product_id = p.id AND cover.position = 0
      WHERE ci.cart_id = ${cartId}::uuid`;
    return rows.map(({ store_id, store_slug, store_name, ...line }) => ({ ...line, store: { id: store_id, slug: store_slug, name: store_name } }));
  }

  async applyReview(cartId: string, updates: CartReview['updates']): Promise<void> {
    await this.prisma.$transaction(
      updates.map(({ itemId, quantity, priceSeenCents }) =>
        this.prisma.cartItem.updateMany({ where: { id: itemId, cartId }, data: { quantity, priceSeenCents } }),
      ),
    );
  }

  merge(userId: string, guestTokenHash: string, ownSellerId: string | null): Promise<void> {
    return this.prisma.$transaction(async (tx) => {
      const guest = await lockCart(tx, Prisma.sql`token_hash = ${guestTokenHash}`);
      if (!guest) return;
      const account = await lockCart(tx, Prisma.sql`user_id = ${userId}::uuid`);
      if (!account) {
        await tx.cart.update({ where: { id: guest }, data: { userId, tokenHash: null, lastUsedAt: new Date() } });
        await dropUnsellable(tx, guest, ownSellerId);
        return;
      }
      await addGuestItems(tx, guest, account, ownSellerId);
      await tx.cart.delete({ where: { id: guest } });
      await tx.cart.update({ where: { id: account }, data: { lastUsedAt: new Date() } });
    });
  }

  async shippingOf(sellerIds: readonly string[]): Promise<Map<string, StoreShipping>> {
    const rows = await this.prisma.shippingSettings.findMany({
      where: { sellerId: { in: [...sellerIds] } },
      select: { sellerId: true, rates: true, freeShippingThresholdCents: true, handlingDays: true },
    });
    return new Map(rows.map(({ sellerId, rates, ...rest }) => [sellerId, { ...rest, rates: rates as StoreShipping['rates'] }]));
  }

  async deleteGuestCartsUnusedSince(before: Date): Promise<number> {
    return (await this.prisma.cart.deleteMany({ where: { userId: null, lastUsedAt: { lt: before } } })).count;
  }
}

/** Trava a linha do carrinho e devolve o id; nulo se não existe. */
async function lockCart(tx: Tx, where: Prisma.Sql): Promise<string | null> {
  const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM carts WHERE ${where} FOR UPDATE`;
  return row?.id ?? null;
}

interface GuestItem {
  variantId: string;
  quantity: number;
  priceCents: number;
  free: number;
  current: number | null;
}

/** Os itens do visitante que podem ir para a conta: à venda, com disponível e de outra loja (RN-16). */
async function mergeableItems(tx: Tx, guest: string, account: string, ownSellerId: string | null): Promise<GuestItem[]> {
  return tx.$queryRaw<GuestItem[]>`
    SELECT gi.variant_id AS "variantId", gi.quantity, v.price_cents AS "priceCents", (v.stock - v.reserved)::int AS free,
           ai.quantity AS current
    FROM cart_items gi
    JOIN product_variants v ON v.id = gi.variant_id
    JOIN products p ON p.id = v.product_id
    JOIN sellers s ON s.id = p.seller_id
    LEFT JOIN cart_items ai ON ai.cart_id = ${account}::uuid AND ai.variant_id = gi.variant_id
    WHERE gi.cart_id = ${guest}::uuid AND ${ACTIVE_VARIANT} AND ${VISIBLE_PRODUCT} AND v.stock > v.reserved
      AND (${ownSellerId}::uuid IS NULL OR v.seller_id <> ${ownSellerId}::uuid)
    ORDER BY gi.added_at, gi.id`;
}

async function addGuestItems(tx: Tx, guest: string, account: string, ownSellerId: string | null): Promise<void> {
  let count = await tx.cartItem.count({ where: { cartId: account } });
  for (const item of await mergeableItems(tx, guest, account, ownSellerId)) {
    const total = Math.min((item.current ?? 0) + item.quantity, item.free, MAX_QUANTITY);
    if (item.current === null && count >= MAX_ITEMS) continue;
    if (item.current === null) count++;
    await tx.cartItem.upsert({
      where: { cartId_variantId: { cartId: account, variantId: item.variantId } },
      create: { cartId: account, variantId: item.variantId, quantity: total, priceSeenCents: item.priceCents },
      update: { quantity: total },
    });
  }
}

/** O carrinho adotado pela conta perde o que é da loja dela (RN-16). */
async function dropUnsellable(tx: Tx, cartId: string, ownSellerId: string | null): Promise<void> {
  if (!ownSellerId) return;
  await tx.$executeRaw`
    DELETE FROM cart_items ci USING product_variants v
    WHERE ci.cart_id = ${cartId}::uuid AND v.id = ci.variant_id AND v.seller_id = ${ownSellerId}::uuid`;
}

// Só o id da loja da conta, sem o resto da loja (documento, chave Pix): é o que o RN-16 precisa.
@Injectable()
export class PrismaSellerOfUser implements SellerOfUser {
  constructor(private readonly prisma: PrismaService) {}

  async sellerIdOf(userId: string): Promise<string | null> {
    return (await this.prisma.seller.findUnique({ where: { userId }, select: { id: true } }))?.id ?? null;
  }
}
