import { Injectable } from '@nestjs/common';

import { type Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import { ACTIVE_VARIANT, VISIBLE_PRODUCT } from '../../../shared/storefront/for-sale.js';
import type { CartLine } from '../../cart/domain/cart-review.js';
import type { StoreShipping } from '../../cart/domain/shipping-quote.js';
import type { CheckoutReader, NewPayment, OrderRepository, PlacedOrder } from '../application/order.repository.js';
import type { DomainError } from '../../../shared/errors/domain-error.js';
import {
  explainFailedReservation,
  formatOrderNumber,
  type DraftItem,
  type OrderDraft,
  type ShippingAddressSnapshot,
  type VariantNow,
} from '../domain/order.js';

type Tx = Prisma.TransactionClient;

interface LineRow extends Omit<CartLine, 'store'> {
  store_id: string;
  store_slug: string;
  store_name: string;
}

// O que o checkout lê dos outros módulos (carrinho, endereços, lojas), com consultas próprias: a
// regra de "à venda" vem do mesmo arquivo da vitrine, e nada aqui importa a infra de outro módulo.
@Injectable()
export class PrismaCheckoutReader implements CheckoutReader {
  constructor(private readonly prisma: PrismaService) {}

  async cartLines(userId: string): Promise<CartLine[]> {
    const rows = await this.prisma.$queryRaw<LineRow[]>`
      SELECT ci.id AS "itemId", v.id AS "variantId", p.slug AS "productSlug", p.title, cover.path AS "coverPath",
             v.size, v.color, v.price_cents AS "priceCents", v.compare_at_cents AS "compareAtCents",
             ci.price_seen_cents AS "priceSeenCents", ci.quantity, (v.stock - v.reserved)::int AS free,
             (${ACTIVE_VARIANT} AND ${VISIBLE_PRODUCT}) AS sellable, ci.added_at AS "addedAt",
             s.id AS store_id, s.slug AS store_slug, s.store_name
      FROM carts c
      JOIN cart_items ci ON ci.cart_id = c.id
      JOIN product_variants v ON v.id = ci.variant_id
      JOIN products p ON p.id = v.product_id
      JOIN sellers s ON s.id = p.seller_id
      LEFT JOIN product_images cover ON cover.product_id = p.id AND cover.position = 0
      WHERE c.user_id = ${userId}::uuid`;
    return rows.map(({ store_id, store_slug, store_name, ...line }) => ({ ...line, store: { id: store_id, slug: store_slug, name: store_name } }));
  }

  async address(userId: string, addressId: string): Promise<ShippingAddressSnapshot | null> {
    return this.prisma.address.findFirst({
      where: { id: addressId, userId },
      select: { recipientName: true, zipCode: true, street: true, number: true, complement: true, district: true, city: true, state: true },
    }) as Promise<ShippingAddressSnapshot | null>;
  }

  async sellerIdOf(userId: string): Promise<string | null> {
    return (await this.prisma.seller.findUnique({ where: { userId }, select: { id: true } }))?.id ?? null;
  }

  async shippingOf(sellerIds: readonly string[]): Promise<Map<string, StoreShipping>> {
    const rows = await this.prisma.shippingSettings.findMany({
      where: { sellerId: { in: [...sellerIds] } },
      select: { sellerId: true, rates: true, freeShippingThresholdCents: true, handlingDays: true },
    });
    return new Map(rows.map(({ sellerId, rates, ...rest }) => [sellerId, { ...rest, rates: rates as StoreShipping['rates'] }]));
  }

  async commissionBpsOf(sellerIds: readonly string[]): Promise<Map<string, number | null>> {
    const rows = await this.prisma.seller.findMany({ where: { id: { in: [...sellerIds] } }, select: { id: true, commissionBps: true } });
    return new Map(rows.map((row) => [row.id, row.commissionBps]));
  }
}

@Injectable()
export class PrismaOrderRepository implements OrderRepository {
  constructor(private readonly prisma: PrismaService) {}

  place(draft: OrderDraft): Promise<PlacedOrder> {
    return this.prisma.$transaction(async (tx) => {
      // Reserva primeiro: se não couber, nada foi escrito e o número da sequência não é gasto.
      await reserveStock(tx, draft);
      const [sequence] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('order_number_seq') AS n`;
      const number = formatOrderNumber(sequence!.n);
      const order = await tx.order.create({ data: orderData(draft, number), select: { id: true } });
      return { orderId: order.id, number };
    });
  }

  async recordPayment(orderId: string, payment: NewPayment): Promise<void> {
    await this.prisma.payment.create({ data: { orderId, ...payment } });
  }
}

/** Os itens do pedido, uma linha por variante. */
function itemsOf(draft: OrderDraft): DraftItem[] {
  return draft.sellerOrders.flatMap((sellerOrder) => sellerOrder.items);
}

/**
 * RN-6, RNF-4: `UPDATE ... WHERE stock - reserved >= q` no banco, nunca ler, somar e gravar. Duas
 * compras ao mesmo tempo se serializam na linha da variante: a segunda reavalia a condição depois
 * da primeira e, se não couber, não atualiza nada. O mesmo UPDATE confere o preço que o pedido
 * congelou e se o item ainda está à venda (produto ativo, loja aprovada, variante na grade): o que
 * mudou entre a leitura do carrinho e a reserva também não reserva. Em ordem de id, para duas
 * compras com as mesmas variantes não se travarem uma à outra.
 */
async function reserveStock(tx: Tx, draft: OrderDraft): Promise<void> {
  const items = itemsOf(draft).toSorted((a, b) => (a.variantId < b.variantId ? -1 : 1));
  for (const item of items) {
    const updated = await tx.$executeRaw`
      UPDATE product_variants v SET reserved = v.reserved + ${item.quantity}, updated_at = now()
      FROM products p, sellers s
      WHERE v.id = ${item.variantId}::uuid AND p.id = v.product_id AND s.id = p.seller_id
        AND ${ACTIVE_VARIANT} AND ${VISIBLE_PRODUCT}
        AND v.price_cents = ${item.unitPriceCents} AND v.stock - v.reserved >= ${item.quantity}`;
    if (updated === 0) throw await whyNotReserved(tx, item);
  }
}

/** A reserva não coube: lê como a variante está agora e explica (fora de venda, preço mudado ou sem estoque). */
async function whyNotReserved(tx: Tx, item: DraftItem): Promise<DomainError> {
  const [row] = await tx.$queryRaw<VariantNow[]>`
    SELECT v.price_cents AS "priceCents", (v.stock - v.reserved)::int AS free, (${ACTIVE_VARIANT} AND ${VISIBLE_PRODUCT}) AS sellable
    FROM product_variants v
    JOIN products p ON p.id = v.product_id
    JOIN sellers s ON s.id = p.seller_id
    WHERE v.id = ${item.variantId}::uuid`;
  return explainFailedReservation(item, row ?? null);
}

function orderData(draft: OrderDraft, number: string): Prisma.OrderUncheckedCreateInput {
  return {
    number,
    userId: draft.userId,
    shippingAddress: draft.address,
    itemsTotalCents: draft.itemsTotalCents,
    shippingTotalCents: draft.shippingTotalCents,
    grandTotalCents: draft.grandTotalCents,
    reservationExpiresAt: draft.expiresAt,
    sellerOrders: {
      create: draft.sellerOrders.map((sellerOrder) => ({
        sellerId: sellerOrder.sellerId,
        itemsSubtotalCents: sellerOrder.itemsSubtotalCents,
        shippingCents: sellerOrder.shippingCents,
        commissionBps: sellerOrder.commissionBps,
        commissionCents: sellerOrder.commissionCents,
        payoutAmountCents: sellerOrder.payoutAmountCents,
        items: { create: sellerOrder.items },
      })),
    },
    reservations: {
      create: itemsOf(draft).map((item) => ({ variantId: item.variantId, quantity: item.quantity, expiresAt: draft.expiresAt })),
    },
  };
}
