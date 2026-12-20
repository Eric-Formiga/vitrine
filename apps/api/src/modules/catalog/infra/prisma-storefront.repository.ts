import { Injectable } from '@nestjs/common';

import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import type { ListingQuery, StorefrontRepository } from '../application/storefront.repository.js';
import type { ProductCondition } from '../domain/product.js';
import type {
  ListingFilters,
  ListingItem,
  ListingPosition,
  ListingSort,
  StorefrontProduct,
  StoreProfile,
  StoreSummary,
  VariantStock,
} from '../domain/storefront.js';

interface ListingRow {
  id: string;
  slug: string;
  title: string;
  condition: ProductCondition;
  store_slug: string;
  store_name: string;
  cover_path: string | null;
  min_price_cents: number;
  compare_at_cents: number | null;
  sold_out: boolean;
  published_at: Date;
}

// `p` é o produto e `v` a variante em todas as consultas daqui.
const ACTIVE_VARIANT = Prisma.sql`v.product_id = p.id AND v.archived_at IS NULL`;
const AVAILABLE = Prisma.sql`v.stock > v.reserved`;

/** O mesmo "visível" da listagem, para as consultas de um produto só. */
const VISIBLE = { status: 'ACTIVE', seller: { status: 'APPROVED' } } as const;

/** Esgotados por último; o id desempata, para a ordem ser sempre a mesma (AC-091). */
const ORDER_BY: Record<ListingSort, Prisma.Sql> = {
  newest: Prisma.sql`a.sold_out, p.published_at DESC, p.id DESC`,
  price_asc: Prisma.sql`a.sold_out, p.min_price_cents, p.id`,
  price_desc: Prisma.sql`a.sold_out, p.min_price_cents DESC, p.id DESC`,
};

@Injectable()
export class PrismaStorefrontRepository implements StorefrontRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list({ filters, sort, after, take }: ListingQuery): Promise<ListingItem[]> {
    const where = [...productConditions(filters), variantCondition(filters), ...(after ? [isAfter(after)] : [])];
    const rows = await this.prisma.$queryRaw<ListingRow[]>`
      SELECT p.id, p.slug, p.title, p.condition::text AS condition, p.published_at, p.min_price_cents,
             s.slug AS store_slug, s.store_name, cover.path AS cover_path,
             cheapest.compare_at_cents, a.sold_out
      FROM products p
      JOIN sellers s ON s.id = p.seller_id
      CROSS JOIN LATERAL (
        SELECT NOT EXISTS (SELECT 1 FROM product_variants v WHERE ${ACTIVE_VARIANT} AND ${AVAILABLE}) AS sold_out
      ) a
      LEFT JOIN LATERAL (
        SELECT v.compare_at_cents FROM product_variants v
        WHERE ${ACTIVE_VARIANT}
        ORDER BY v.price_cents, v.compare_at_cents DESC NULLS LAST
        LIMIT 1
      ) cheapest ON true
      LEFT JOIN product_images cover ON cover.product_id = p.id AND cover.position = 0
      WHERE p.status = 'ACTIVE' AND s.status = 'APPROVED' AND ${Prisma.join(where, ' AND ')}
      ORDER BY ${ORDER_BY[sort]}
      LIMIT ${take}`;
    return rows.map(toListingItem);
  }

  async findProduct(storeSlug: string, productSlug: string): Promise<StorefrontProduct | null> {
    const row = await this.prisma.product.findFirst({
      where: { ...VISIBLE, slug: productSlug, seller: { ...VISIBLE.seller, slug: storeSlug } },
      select: {
        id: true,
        slug: true,
        title: true,
        description: true,
        condition: true,
        categoryId: true,
        seller: { select: { slug: true, storeName: true } },
        images: { select: { path: true, alt: true, color: true }, orderBy: { position: 'asc' } },
        variants: {
          where: { archivedAt: null },
          select: {
            id: true,
            size: true,
            color: true,
            colorHex: true,
            priceCents: true,
            compareAtCents: true,
            stock: true,
            reserved: true,
          },
        },
      },
    });
    if (!row) return null;
    const { seller, variants, ...product } = row;
    return {
      ...product,
      store: { slug: seller.slug, name: seller.storeName },
      variants: variants.map(({ stock, reserved, ...variant }) => ({ ...variant, free: stock - reserved })),
    };
  }

  async findStock(productId: string): Promise<VariantStock[] | null> {
    const row = await this.prisma.product.findFirst({
      where: { ...VISIBLE, id: productId },
      select: { variants: { where: { archivedAt: null }, select: { id: true, stock: true, reserved: true } } },
    });
    return row?.variants.map(({ id, stock, reserved }) => ({ id, free: stock - reserved })) ?? null;
  }

  async findStore(slug: string): Promise<StoreProfile | null> {
    const row = await this.prisma.seller.findFirst({
      where: { slug, status: 'APPROVED' },
      select: { slug: true, storeName: true, bio: true, instagram: true, approvedAt: true },
    });
    if (!row) return null;
    return { slug: row.slug, name: row.storeName, bio: row.bio, instagram: row.instagram, joinedAt: row.approvedAt };
  }

  listStores(): Promise<StoreSummary[]> {
    return this.prisma.$queryRaw<StoreSummary[]>`
      SELECT s.slug, s.store_name AS name, s.bio, count(*)::int AS "productCount"
      FROM sellers s
      JOIN products p ON p.seller_id = s.id
      WHERE s.status = 'APPROVED' AND p.status = 'ACTIVE'
        AND EXISTS (SELECT 1 FROM product_variants v WHERE ${ACTIVE_VARIANT} AND ${AVAILABLE})
      GROUP BY s.id
      ORDER BY s.store_name, s.id`;
  }
}

function productConditions({ categoryIds, sellerSlug, condition }: ListingFilters): Prisma.Sql[] {
  const conditions: Prisma.Sql[] = [];
  if (categoryIds) conditions.push(Prisma.sql`p.category_id = ANY(${[...categoryIds]}::uuid[])`);
  if (sellerSlug !== undefined) conditions.push(Prisma.sql`s.slug = ${sellerSlug}`);
  if (condition) conditions.push(Prisma.sql`p.condition = ${condition}::product_condition`);
  return conditions;
}

/** Um EXISTS só: uma mesma variante precisa atender a todos os filtros (AC-089). */
function variantCondition({ sizes, priceMinCents, priceMaxCents, promo, includeSoldOut }: ListingFilters): Prisma.Sql {
  const conditions = [ACTIVE_VARIANT];
  if (!includeSoldOut) conditions.push(AVAILABLE);
  if (sizes.length > 0) conditions.push(Prisma.sql`v.size = ANY(${[...sizes]}::text[])`);
  if (priceMinCents !== undefined) conditions.push(Prisma.sql`v.price_cents >= ${priceMinCents}`);
  if (priceMaxCents !== undefined) conditions.push(Prisma.sql`v.price_cents <= ${priceMaxCents}`);
  // O banco garante que o preço "de", quando existe, é maior que o preço.
  if (promo) conditions.push(Prisma.sql`v.compare_at_cents IS NOT NULL`);
  return Prisma.sql`EXISTS (SELECT 1 FROM product_variants v WHERE ${Prisma.join(conditions, ' AND ')})`;
}

function isAfter({ sort, soldOut, key, id }: ListingPosition): Prisma.Sql {
  const inGroup = {
    newest: Prisma.sql`(p.published_at, p.id) < (${String(key)}::timestamp, ${id}::uuid)`,
    price_asc: Prisma.sql`(p.min_price_cents, p.id) > (${Number(key)}::int, ${id}::uuid)`,
    price_desc: Prisma.sql`(p.min_price_cents, p.id) < (${Number(key)}::int, ${id}::uuid)`,
  }[sort];
  return Prisma.sql`(a.sold_out > ${soldOut} OR (a.sold_out = ${soldOut} AND ${inGroup}))`;
}

function toListingItem(row: ListingRow): ListingItem {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    condition: row.condition,
    store: { slug: row.store_slug, name: row.store_name },
    coverPath: row.cover_path,
    priceCents: row.min_price_cents,
    compareAtCents: row.compare_at_cents,
    soldOut: row.sold_out,
    publishedAt: row.published_at,
  };
}
