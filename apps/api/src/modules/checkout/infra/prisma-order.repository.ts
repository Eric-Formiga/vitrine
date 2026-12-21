import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { type Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import { appendOrderEvent } from '../../../shared/outbox/outbox.js';
import { ACTIVE_VARIANT, VISIBLE_PRODUCT } from '../../../shared/storefront/for-sale.js';
import type { CartLine } from '../../cart/domain/cart-review.js';
import type { StoreShipping } from '../../cart/domain/shipping-quote.js';
import type {
  CheckoutReader,
  IdempotencyClaim,
  ExpiredOrder,
  IdempotencyStore,
  NewPayment,
  OrderRepository,
  OrderStatusSnapshot,
  PlacedOrder,
  StartedOrder,
  StoredCheckout,
} from '../application/order.repository.js';
import { IDEMPOTENCY_STALE_MS, IDEMPOTENCY_TTL_MS } from '../domain/idempotency.js';
import type { DomainError } from '../../../shared/errors/domain-error.js';
import {
  explainFailedReservation,
  formatOrderNumber,
  REUSE_MIN_REMAINING_MS,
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
             ci.price_seen_cents AS "priceSeenCents", ci.quantity, (v.stock - v.reserved + COALESCE(own.held, 0))::int AS free,
             (${ACTIVE_VARIANT} AND ${VISIBLE_PRODUCT}) AS sellable, ci.added_at AS "addedAt",
             s.id AS store_id, s.slug AS store_slug, s.store_name
      FROM carts c
      JOIN cart_items ci ON ci.cart_id = c.id
      JOIN product_variants v ON v.id = ci.variant_id
      JOIN products p ON p.id = v.product_id
      JOIN sellers s ON s.id = p.seller_id
      LEFT JOIN product_images cover ON cover.product_id = p.id AND cover.position = 0
      -- O que a própria pessoa já segura em pedidos aguardando pagamento conta como livre: o pedido novo
      -- substitui esses (a reserva deles é solta na mesma transação) e não pode ser barrado por elas.
      LEFT JOIN LATERAL (
        SELECT SUM(sr.quantity) AS held
        FROM stock_reservations sr JOIN orders o ON o.id = sr.order_id
        WHERE sr.variant_id = v.id AND sr.status = 'ACTIVE' AND o.status = 'PENDING_PAYMENT' AND o.user_id = c.user_id
      ) own ON true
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
      // O pedido pendente anterior da pessoa solta o estoque antes: o pedido novo pode precisar dele. Todas as
      // variantes envolvidas (as soltas e as reservadas) são travadas numa passada só, em ordem de id.
      const superseded = await supersedePending(tx, draft);
      // Reserva antes de gastar o número: se não couber, nada foi escrito e a sequência não anda.
      await reserveStock(tx, draft);
      const [sequence] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('order_number_seq') AS n`;
      const number = formatOrderNumber(sequence!.n);
      const order = await tx.order.create({ data: orderData(draft, number), select: { id: true } });
      return { orderId: order.id, number, superseded };
    });
  }

  async recordPayment(orderId: string, payment: NewPayment): Promise<void> {
    await this.prisma.payment.create({ data: { orderId, ...payment } });
  }

  async findPending(userId: string, fingerprint: string): Promise<StartedOrder | null> {
    const order = await this.prisma.order.findFirst({
      where: {
        userId,
        fingerprint,
        status: 'PENDING_PAYMENT',
        reservationExpiresAt: { gt: new Date(Date.now() + REUSE_MIN_REMAINING_MS) },
        // Sem a página de pagamento ainda (outra requisição no meio da criação): não há o que devolver.
        payment: { isNot: null },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, number: true, reservationExpiresAt: true, payment: { select: { checkoutUrl: true } } },
    });
    if (!order?.payment) return null;
    return { orderId: order.id, number: order.number, checkoutUrl: order.payment.checkoutUrl, expiresAt: order.reservationExpiresAt };
  }

  failPayment(orderId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      // O UPDATE condicional decide quem muda o pedido: se ele já foi pago ou expirado, nada é desfeito.
      await lockOrder(tx, orderId);
      const changed = await tx.$executeRaw`
        UPDATE orders SET status = 'PAYMENT_FAILED', updated_at = now() WHERE id = ${orderId}::uuid AND status = 'PENDING_PAYMENT'`;
      if (changed === 0) return false;
      await releaseReservations(tx, orderId);
      return true;
    });
  }

  async dueForExpiration(limit: number): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM orders
      WHERE status IN ('PENDING_PAYMENT', 'PAYMENT_FAILED') AND reservation_expires_at <= now()
      ORDER BY reservation_expires_at, id LIMIT ${limit}`;
    return rows.map((row) => row.id);
  }

  expire(orderId: string): Promise<ExpiredOrder | null> {
    return this.prisma.$transaction(async (tx) => {
      // A ordem de travas é sempre a mesma: o pedido, depois as reservas dele e as variantes por id. Quem confirma
      // o pagamento trava o pedido primeiro; se ele chegou antes, o UPDATE condicional abaixo não encontra mais
      // um pedido aguardando e a expiração não faz nada (AC-168).
      await lockOrder(tx, orderId);
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        UPDATE orders SET status = 'EXPIRED', updated_at = now()
        WHERE id = ${orderId}::uuid AND status IN ('PENDING_PAYMENT', 'PAYMENT_FAILED') AND reservation_expires_at <= now()
        RETURNING id`;
      if (!row) return null;
      const released = await releaseReservations(tx, orderId);
      // O fato "pedido expirou" sai pela outbox, na mesma transação: sem a expiração, não há evento. Pedido que
      // já não segurava estoque (o Asaas falhou ao criar o Checkout, T-046) expira em silêncio: a pessoa já foi
      // avisada do erro e pode ter comprado de novo; um e-mail de "pedido expirou" a confundiria.
      if (released > 0) await appendOrderEvent(tx, 'OrderExpired', orderId);
      return { orderId, checkoutId: await checkoutIdOf(tx, orderId) };
    });
  }

  async statusOf(userId: string, orderId: string): Promise<OrderStatusSnapshot | null> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, userId },
      select: {
        id: true,
        number: true,
        status: true,
        reservationExpiresAt: true,
        paidAt: true,
        grandTotalCents: true,
        payment: { select: { checkoutUrl: true } },
        sellerOrders: {
          orderBy: { createdAt: 'asc' },
          select: {
            itemsSubtotalCents: true,
            shippingCents: true,
            shipDeadlineAt: true,
            seller: { select: { storeName: true } },
            items: { orderBy: { productTitle: 'asc' }, select: { productTitle: true, variantLabel: true, imageUrl: true, quantity: true, unitPriceCents: true, totalCents: true } },
          },
        },
      },
    });
    if (!order) return null;
    return {
      orderId: order.id,
      number: order.number,
      status: order.status,
      reservationExpiresAt: order.reservationExpiresAt,
      checkoutUrl: order.payment?.checkoutUrl ?? null,
      paidAt: order.paidAt,
      grandTotalCents: order.grandTotalCents,
      stores: order.sellerOrders.map((so) => ({
        storeName: so.seller.storeName,
        items: so.items.map(({ productTitle, ...item }) => ({ title: productTitle, ...item })),
        subtotalCents: so.itemsSubtotalCents,
        shippingCents: so.shippingCents,
        shipDeadlineAt: so.shipDeadlineAt,
      })),
    };
  }
}

/** Trava a linha do pedido até o fim da transação: o primeiro passo de quem muda um pedido e solta as reservas dele. */
async function lockOrder(tx: Tx, orderId: string): Promise<void> {
  await tx.$executeRaw`SELECT 1 FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
}

/** O Checkout do Asaas do pedido, se ele chegou a ter página de pagamento. */
async function checkoutIdOf(tx: Tx, orderId: string): Promise<string | null> {
  const payment = await tx.payment.findUnique({ where: { orderId }, select: { asaasCheckoutId: true } });
  return payment?.asaasCheckoutId ?? null;
}

/**
 * Quem começa um pedido novo deixa o pedido pendente anterior para trás (outro carrinho ou outro endereço: o
 * mesmo teria sido reaproveitado): ele expira e solta o estoque na mesma transação do pedido novo.
 *
 * A ordem de travas é a de sempre (os pedidos, as reservas deles, as variantes por id), e as variantes são
 * travadas todas de uma vez, as que o pedido antigo solta e as que o novo reserva, em ordem de id: em duas
 * passadas, outro comprador na ordem contrária faria o Postgres derrubar um dos dois (deadlock, 40P01).
 */
async function supersedePending(tx: Tx, draft: OrderDraft): Promise<ExpiredOrder[]> {
  const pending = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM orders WHERE user_id = ${draft.userId}::uuid AND status = 'PENDING_PAYMENT' ORDER BY id FOR UPDATE`;
  const held = pending.length === 0 ? [] : await tx.$queryRaw<{ variantId: string }[]>`
    SELECT variant_id AS "variantId" FROM stock_reservations
    WHERE order_id = ANY(${pending.map((o) => o.id)}::uuid[]) AND status = 'ACTIVE' ORDER BY variant_id FOR UPDATE`;
  await lockVariants(tx, [...itemsOf(draft).map((item) => item.variantId), ...held.map((h) => h.variantId)]);

  // O UPDATE condicional é quem decide: um pedido que foi pago no meio do caminho não é expirado nem solta estoque.
  const expired = pending.length === 0 ? [] : await tx.$queryRaw<{ id: string }[]>`
    UPDATE orders SET status = 'EXPIRED', updated_at = now()
    WHERE id = ANY(${pending.map((o) => o.id)}::uuid[]) AND status = 'PENDING_PAYMENT'
    RETURNING id`;
  const superseded: ExpiredOrder[] = [];
  for (const { id } of expired.toSorted((a, b) => (a.id < b.id ? -1 : 1))) {
    await releaseReservations(tx, id);
    superseded.push({ orderId: id, checkoutId: await checkoutIdOf(tx, id) });
  }
  return superseded;
}

/** Trava as variantes, sem repetir, em ordem de id (a ordem de quem reserva e de quem solta). */
async function lockVariants(tx: Tx, variantIds: readonly string[]): Promise<void> {
  const ids = [...new Set(variantIds)].toSorted();
  if (ids.length > 0) await tx.$executeRaw`SELECT 1 FROM product_variants WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
}

/**
 * Solta as reservas ativas do pedido: `reserved -= q` em cada variante, na mesma ordem de id da reserva
 * (sem deadlock com um checkout em andamento), e as reservas viram RELEASED. Só as ACTIVE: repetir não
 * solta duas vezes. Devolve quantas soltou (zero: o pedido já não segurava estoque).
 */
async function releaseReservations(tx: Tx, orderId: string): Promise<number> {
  const held = await tx.$queryRaw<{ variantId: string; quantity: number }[]>`
    SELECT variant_id AS "variantId", quantity FROM stock_reservations
    WHERE order_id = ${orderId}::uuid AND status = 'ACTIVE' ORDER BY variant_id FOR UPDATE`;
  for (const { variantId, quantity } of held) {
    await tx.$executeRaw`UPDATE product_variants SET reserved = reserved - ${quantity}, updated_at = now() WHERE id = ${variantId}::uuid`;
  }
  await tx.$executeRaw`UPDATE stock_reservations SET status = 'RELEASED' WHERE order_id = ${orderId}::uuid AND status = 'ACTIVE'`;
  return held.length;
}

interface KeyRow {
  requestHash: string;
  response: StoredCheckout | null;
  stale: boolean;
}

// Chaves de idempotência por pessoa. Os prazos são contados pelo relógio do banco (`now()`), o mesmo
// que carimba `created_at`: sem depender de dois relógios e de fuso.
@Injectable()
export class PrismaIdempotencyStore implements IdempotencyStore {
  constructor(private readonly prisma: PrismaService) {}

  async claim(userId: string, key: string, requestHash: string): Promise<IdempotencyClaim> {
    // A chave vencida da pessoa vale como nova (e a tabela não acumula o que já passou).
    await this.prisma.$executeRaw`DELETE FROM idempotency_keys WHERE user_id = ${userId}::uuid AND expires_at <= now()`;
    const claimId = randomUUID();
    const inserted = await this.prisma.$executeRaw`
      INSERT INTO idempotency_keys (user_id, key, request_hash, claim_id, expires_at)
      VALUES (${userId}::uuid, ${key}, ${requestHash}, ${claimId}::uuid, now() + (${IDEMPOTENCY_TTL_MS}::int * interval '1 millisecond'))
      ON CONFLICT (user_id, key) DO NOTHING`;
    if (inserted === 1) return { kind: 'claimed', claimId };
    return this.decide(userId, key, requestHash);
  }

  async complete(userId: string, key: string, claimId: string, response: StoredCheckout): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE idempotency_keys SET response = ${JSON.stringify(response)}::jsonb, status_code = 201
      WHERE user_id = ${userId}::uuid AND key = ${key} AND claim_id = ${claimId}::uuid AND response IS NULL`;
  }

  async release(userId: string, key: string, claimId: string): Promise<void> {
    await this.prisma.$executeRaw`
      DELETE FROM idempotency_keys WHERE user_id = ${userId}::uuid AND key = ${key} AND claim_id = ${claimId}::uuid AND response IS NULL`;
  }

  /** A chave já existe: outro corpo, resposta guardada, andamento abandonado (retoma) ou andamento de verdade. */
  private async decide(userId: string, key: string, requestHash: string): Promise<IdempotencyClaim> {
    const [row] = await this.prisma.$queryRaw<KeyRow[]>`
      SELECT request_hash AS "requestHash", response,
             created_at < now() - (${IDEMPOTENCY_STALE_MS}::int * interval '1 millisecond') AS stale
      FROM idempotency_keys WHERE user_id = ${userId}::uuid AND key = ${key}`;
    // Soltaram a chave neste instante: a próxima volta da espera a pega.
    if (!row) return { kind: 'busy' };
    if (row.requestHash !== requestHash) return { kind: 'conflict' };
    if (row.response) return { kind: 'replay', response: row.response };
    if (!row.stale) return { kind: 'busy' };
    const claimId = await this.takeOver(userId, key);
    return claimId ? { kind: 'claimed', claimId } : { kind: 'busy' };
  }

  /**
   * Só uma das requisições que acham o andamento abandonado o retoma: o UPDATE condicional decide. O
   * dono novo ganha outro `claim_id`; a requisição antiga, se ainda estiver viva, não guarda mais nada nela.
   */
  private async takeOver(userId: string, key: string): Promise<string | null> {
    const claimId = randomUUID();
    const taken = await this.prisma.$executeRaw`
      UPDATE idempotency_keys SET created_at = now(), claim_id = ${claimId}::uuid
      WHERE user_id = ${userId}::uuid AND key = ${key} AND response IS NULL
        AND created_at < now() - (${IDEMPOTENCY_STALE_MS}::int * interval '1 millisecond')`;
    return taken === 1 ? claimId : null;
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
    fingerprint: draft.fingerprint,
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
