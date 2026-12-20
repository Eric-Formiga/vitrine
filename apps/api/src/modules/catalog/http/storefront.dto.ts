import { applyDecorators } from '@nestjs/common';
import { ApiQuery, type ApiQueryOptions } from '@nestjs/swagger';
import { z } from 'zod';

import { PRODUCT_CONDITIONS } from '../domain/product.js';
import { ALL_SIZES, LISTING_SORTS, type ListingItem, type ListingPage, type ListingPosition, PAGE_SIZE } from '../domain/storefront.js';

// Formatos das rotas públicas do catálogo (feature vitrine). A saída é montada campo a
// campo: nada do registro do banco vai para o visitante sem passar por aqui.

/** O maior inteiro do Postgres: acima disso, a consulta falharia. */
const MAX_INT = 2_147_483_647;

// ── Cursor ────────────────────────────────────────────────────────────────────

// Cada ordenação tem o seu tipo de chave: um cursor adulterado não chega ao banco.
const positionFields = { soldOut: z.boolean(), id: z.uuid() };
const priceKey = z.int().min(0).max(MAX_INT);
const positionSchema = z.discriminatedUnion('sort', [
  z.object({ sort: z.literal('newest'), key: z.iso.datetime(), ...positionFields }),
  z.object({ sort: z.literal('price_asc'), key: priceKey, ...positionFields }),
  z.object({ sort: z.literal('price_desc'), key: priceKey, ...positionFields }),
]);

export function encodeCursor(position: ListingPosition): string {
  return Buffer.from(JSON.stringify(position)).toString('base64url');
}

function decodeCursor(cursor: string): ListingPosition | null {
  try {
    return positionSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
  } catch {
    return null;
  }
}

// ── Entrada ───────────────────────────────────────────────────────────────────

const INVALID_CURSOR = 'Cursor inválido para esta busca: recomece da primeira página.';
const cents = z
  .string()
  .regex(/^-?\d+$/, 'Informe o preço em centavos, sem casas decimais.')
  .transform(Number)
  .pipe(z.number().min(0, 'O preço não pode ser negativo.').max(MAX_INT, 'Preço alto demais.'))
  .optional();
const flag = z.enum(['true', 'false'], { error: 'Use true ou false.' }).default('false').transform((value) => value === 'true');

export const listingQuerySchema = z
  .object({
    category: z.string().min(1).max(80).optional(),
    seller: z.string().min(1).max(80).optional(),
    size: z
      .string()
      .transform((list) => [...new Set(list.split(',').map((size) => size.trim().toUpperCase()).filter(Boolean))])
      .refine((sizes) => sizes.every((size) => ALL_SIZES.includes(size)), 'Tamanho desconhecido.')
      .default([]),
    priceMin: cents,
    priceMax: cents,
    condition: z.enum(PRODUCT_CONDITIONS, { error: 'Use NEW (novo) ou USED (usado).' }).optional(),
    promo: flag,
    includeSoldOut: flag,
    sort: z.enum(LISTING_SORTS, { error: `Use ${LISTING_SORTS.join(', ')}.` }).default('newest'),
    limit: z.coerce.number().int().min(1).max(PAGE_SIZE).default(PAGE_SIZE),
    cursor: z
      .string()
      .max(500)
      .transform((cursor, ctx) => {
        const position = decodeCursor(cursor);
        if (!position) ctx.addIssue({ code: 'custom', message: INVALID_CURSOR });
        return position ?? z.NEVER;
      })
      .optional(),
  })
  .refine(({ priceMin, priceMax }) => priceMin === undefined || priceMax === undefined || priceMin <= priceMax, {
    path: ['priceMin'],
    message: 'O preço mínimo não pode ser maior que o máximo.',
  })
  .refine(({ cursor, sort }) => !cursor || cursor.sort === sort, { path: ['cursor'], message: INVALID_CURSOR });

export type ListingQueryParams = z.output<typeof listingQuerySchema>;

const LISTING_QUERY: ApiQueryOptions[] = [
  { name: 'category', description: 'Slug da categoria; inclui as subcategorias.' },
  { name: 'seller', description: 'Slug da loja.' },
  { name: 'size', description: 'Tamanhos separados por vírgula, ex.: P,M (qualquer um deles).' },
  { name: 'priceMin', type: 'integer', description: 'Em centavos.' },
  { name: 'priceMax', type: 'integer', description: 'Em centavos.' },
  { name: 'condition', enum: PRODUCT_CONDITIONS },
  { name: 'promo', type: 'boolean', description: 'Só com preço "de".' },
  { name: 'includeSoldOut', type: 'boolean', description: 'Inclui os esgotados, no fim da lista.' },
  { name: 'sort', enum: LISTING_SORTS, description: 'Padrão: newest.' },
  { name: 'limit', type: 'integer', description: `De 1 a ${PAGE_SIZE} (padrão ${PAGE_SIZE}).` },
  { name: 'cursor', description: 'O nextCursor da página anterior, com os mesmos filtros e ordenação.' },
];

export const ApiListingQuery = (): MethodDecorator =>
  applyDecorators(...LISTING_QUERY.map((options) => ApiQuery({ required: false, ...options } as ApiQueryOptions)));

// ── Saída ─────────────────────────────────────────────────────────────────────

export const productCardSchema = z
  .object({
    id: z.uuid(),
    slug: z.string().describe('Único dentro da loja.'),
    title: z.string(),
    condition: z.enum(PRODUCT_CONDITIONS),
    store: z.object({ slug: z.string(), name: z.string() }),
    coverUrl: z.string().nullable(),
    priceCents: z.int().describe('Preço da variante mais barata, em centavos.'),
    compareAtCents: z.int().nullable().describe('Preço "de" da variante mais barata; nulo fora de promoção.'),
    soldOut: z.boolean(),
  })
  .meta({ id: 'ProductCard' });

export const productCardPageSchema = z
  .object({
    data: z.array(productCardSchema),
    nextCursor: z.string().nullable().describe('Nulo na última página.'),
  })
  .meta({ id: 'ProductCardPage' });

export type ProductCard = z.output<typeof productCardSchema>;
export type ProductCardPage = z.output<typeof productCardPageSchema>;

type PublicUrl = (path: string) => string | null;

export function toProductCard(item: ListingItem, publicUrl: PublicUrl): ProductCard {
  return {
    id: item.id,
    slug: item.slug,
    title: item.title,
    condition: item.condition,
    store: { slug: item.store.slug, name: item.store.name },
    coverUrl: item.coverPath ? publicUrl(item.coverPath) : null,
    priceCents: item.priceCents,
    compareAtCents: item.compareAtCents,
    soldOut: item.soldOut,
  };
}

export function toProductCardPage({ items, next }: ListingPage, publicUrl: PublicUrl): ProductCardPage {
  return { data: items.map((item) => toProductCard(item, publicUrl)), nextCursor: next && encodeCursor(next) };
}
