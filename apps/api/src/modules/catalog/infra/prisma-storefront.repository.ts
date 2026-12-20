import { Injectable } from '@nestjs/common';

import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import type { ListingQuery, StorefrontRepository } from '../application/storefront.repository.js';
import type { ProductCondition } from '../domain/product.js';
import type {
  FacetDimension,
  FacetOption,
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
  score: number | null;
}

// `p` é o produto e `v` a variante em todas as consultas daqui.
const ACTIVE_VARIANT = Prisma.sql`v.product_id = p.id AND v.archived_at IS NULL`;
const AVAILABLE = Prisma.sql`v.stock > v.reserved`;

/** O mesmo "visível" da listagem, para as consultas de um produto só. */
const VISIBLE = { status: 'ACTIVE', seller: { status: 'APPROVED' } } as const;

/** Esgotados por último; o id desempata, para a ordem ser sempre a mesma (AC-091). */
const ORDER_BY: Record<ListingSort, Prisma.Sql> = {
  relevance: Prisma.sql`a.sold_out, r.score DESC, p.id DESC`,
  newest: Prisma.sql`a.sold_out, p.published_at DESC, p.id DESC`,
  price_asc: Prisma.sql`a.sold_out, p.min_price_cents, p.id`,
  price_desc: Prisma.sql`a.sold_out, p.min_price_cents DESC, p.id DESC`,
};

@Injectable()
export class PrismaStorefrontRepository implements StorefrontRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list({ filters, sort, after, take, fuzzy = false }: ListingQuery): Promise<ListingItem[]> {
    const text = filters.text ? textSearch(filters.text, fuzzy) : NO_TEXT;
    const where = [...productConditions(filters), variantCondition(filters), text.condition, ...(after ? [isAfter(after)] : [])];
    const rows = await this.prisma.$queryRaw<ListingRow[]>`
      SELECT p.id, p.slug, p.title, p.condition::text AS condition, p.published_at, p.min_price_cents,
             s.slug AS store_slug, s.store_name, cover.path AS cover_path,
             cheapest.compare_at_cents, a.sold_out, ${text.score} AS score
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
      ${text.joins}
      WHERE p.status = 'ACTIVE' AND s.status = 'APPROVED' AND ${Prisma.join(where, ' AND ')}
      ORDER BY ${ORDER_BY[sort]}
      LIMIT ${take}`;
    return rows.map(toListingItem);
  }

  async facet(dimension: FacetDimension, filters: ListingFilters, fuzzy: boolean): Promise<FacetOption[]> {
    const { select, byVariant } = FACET_GROUP[dimension];
    const text = filters.text ? textSearch(filters.text, fuzzy) : NO_TEXT;
    const variantJoin = byVariant
      ? Prisma.sql`JOIN product_variants v ON ${Prisma.join(variantFilters(filters, dimension), ' AND ')}`
      : Prisma.empty;
    const where = [...productConditions(filters, dimension), text.condition, ...(byVariant ? [] : [variantCondition(filters)])];
    return this.prisma.$queryRaw<FacetRow[]>`
      SELECT ${select}, count(DISTINCT p.id)::int AS count
      FROM products p
      JOIN sellers s ON s.id = p.seller_id
      ${variantJoin}
      ${text.joins}
      WHERE p.status = 'ACTIVE' AND s.status = 'APPROVED' AND ${Prisma.join(where, ' AND ')}
      GROUP BY 1, 2`;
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

// ── Busca por texto (feature busca) ───────────────────────────────────────────

interface TextSearch {
  joins: Prisma.Sql;
  condition: Prisma.Sql;
  score: Prisma.Sql;
}

const NO_TEXT: TextSearch = { joins: Prisma.empty, condition: Prisma.sql`true`, score: Prisma.sql`NULL::float8` };

/**
 * Corte de parecença para os erros de digitação (ASM-042), medido no Postgres: "camsia" →
 * "camisa" dá 0,43 e "vestdo" → "vestido" 0,57, mas "calca" → "camisa" dá 0,33.
 */
const FUZZY_MIN = 0.4;

/**
 * O termo é sempre parâmetro (AC-124). `qa` exige todas as palavras (o `websearch_to_tsquery`
 * trata aspas e sinais como texto); `qo` aceita qualquer uma, montada só com os radicais do
 * termo, sem operadores e sem reduzi-los de novo. A nota separa em faixas: todas as palavras (20+), parte delas (10+)
 * e título parecido (0 a 1); dentro da faixa, o `ts_rank_cd` (normalizado, de 0 a 1) desempata.
 */
function textSearch(text: string, fuzzy: boolean): TextSearch {
  const similar = Prisma.sql`word_similarity(immutable_unaccent(lower(${text})), immutable_unaccent(lower(p.title)))`;
  const joins = Prisma.sql`
      CROSS JOIN (
        SELECT websearch_to_tsquery('pt_unaccent', ${text}) AS qa,
               -- Conversão direta (::tsquery), sem to_tsquery: os radicais já vêm reduzidos, e
               -- reduzir de novo estraga alguns ("ateli" viraria "atel"). Sem radical: NULL.
               NULLIF(array_to_string(ARRAY(
                 SELECT quote_literal(lexeme) FROM unnest(tsvector_to_array(to_tsvector('pt_unaccent', ${text}))) AS lexeme
               ), ' | '), '')::tsquery AS qo
      ) q
      CROSS JOIN LATERAL (
        SELECT (CASE
          WHEN p.search_vector @@ q.qa THEN 20 + ts_rank_cd(p.search_vector, q.qa, 32)
          WHEN p.search_vector @@ q.qo THEN 10 + ts_rank_cd(p.search_vector, q.qo, 32)
          ELSE ${similar}
        END)::float8 AS score
      ) r`;
  const matches = Prisma.sql`p.search_vector @@ q.qo`;
  const condition = fuzzy ? Prisma.sql`(${matches} OR ${similar} > ${FUZZY_MIN})` : matches;
  return { joins, condition, score: Prisma.sql`r.score` };
}

/** `omit`: a dimensão que a contagem deixa de fora (AC-128). */
function productConditions({ categoryIds, sellerSlugs, condition }: ListingFilters, omit?: FacetDimension): Prisma.Sql[] {
  const conditions: Prisma.Sql[] = [];
  if (categoryIds) conditions.push(Prisma.sql`p.category_id = ANY(${[...categoryIds]}::uuid[])`);
  if (sellerSlugs.length > 0 && omit !== 'seller') conditions.push(Prisma.sql`s.slug = ANY(${[...sellerSlugs]}::text[])`);
  if (condition && omit !== 'condition') conditions.push(Prisma.sql`p.condition = ${condition}::product_condition`);
  return conditions;
}

/** O que uma mesma variante precisa atender (AC-089, AC-127). */
function variantFilters(filters: ListingFilters, omit?: FacetDimension): Prisma.Sql[] {
  const { sizes, colors, priceMinCents, priceMaxCents, promo, includeSoldOut } = filters;
  const conditions = [ACTIVE_VARIANT];
  if (!includeSoldOut) conditions.push(AVAILABLE);
  if (sizes.length > 0 && omit !== 'size') conditions.push(Prisma.sql`v.size = ANY(${[...sizes]}::text[])`);
  if (colors.length > 0 && omit !== 'color') conditions.push(Prisma.sql`v.color_family = ANY(${[...colors]}::text[])`);
  if (priceMinCents !== undefined) conditions.push(Prisma.sql`v.price_cents >= ${priceMinCents}`);
  if (priceMaxCents !== undefined) conditions.push(Prisma.sql`v.price_cents <= ${priceMaxCents}`);
  // O banco garante que o preço "de", quando existe, é maior que o preço.
  if (promo) conditions.push(Prisma.sql`v.compare_at_cents IS NOT NULL`);
  return conditions;
}

/** Um EXISTS só: uma mesma variante precisa atender a todos os filtros (AC-089). */
function variantCondition(filters: ListingFilters, omit?: FacetDimension): Prisma.Sql {
  return Prisma.sql`EXISTS (SELECT 1 FROM product_variants v WHERE ${Prisma.join(variantFilters(filters, omit), ' AND ')})`;
}

// ── Contagens (feature busca, AC-128) ─────────────────────────────────────────

interface FacetRow {
  value: string;
  label: string;
  count: number;
}

/** Tamanho e cor contam pela variante; loja e condição, pelo produto. */
const FACET_GROUP: Record<FacetDimension, { select: Prisma.Sql; byVariant: boolean }> = {
  size: { select: Prisma.sql`v.size AS value, v.size AS label`, byVariant: true },
  color: { select: Prisma.sql`v.color_family AS value, v.color_family AS label`, byVariant: true },
  seller: { select: Prisma.sql`s.slug AS value, s.store_name AS label`, byVariant: false },
  condition: { select: Prisma.sql`p.condition::text AS value, p.condition::text AS label`, byVariant: false },
};

function isAfter({ sort, soldOut, key, id }: ListingPosition): Prisma.Sql {
  const inGroup = {
    relevance: Prisma.sql`(r.score, p.id) < (${Number(key)}::float8, ${id}::uuid)`,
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
    ...(row.score === null ? {} : { score: row.score }),
  };
}
