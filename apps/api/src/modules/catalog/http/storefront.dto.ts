import { applyDecorators } from '@nestjs/common';
import { ApiQuery, type ApiQueryOptions } from '@nestjs/swagger';
import { z } from 'zod';

import { PRODUCT_CONDITIONS } from '../domain/product.js';
import {
  ALL_SIZES,
  availabilityOf,
  isSoldOut,
  LISTING_SORTS,
  type ListingItem,
  type ListingPage,
  type ListingPosition,
  PAGE_SIZE,
  textHashOf,
  type StorefrontProductDetail,
  type StoreProfile,
  type StoreSummary,
  type VariantStock,
} from '../domain/storefront.js';
import { sizeChartSchema, sizeTypeSchema } from './category.dto.js';

// Formatos das rotas públicas do catálogo (feature vitrine). A saída é montada campo a
// campo: nada do registro do banco vai para o visitante sem passar por aqui.

/** O maior inteiro do Postgres: acima disso, a consulta falharia. */
const MAX_INT = 2_147_483_647;

// ── Cursor ────────────────────────────────────────────────────────────────────

// Cada ordenação tem o seu tipo de chave: um cursor adulterado não chega ao banco.
const positionFields = { soldOut: z.boolean(), id: z.uuid() };
const priceKey = z.int().min(0).max(MAX_INT);
const positionSchema = z.discriminatedUnion('sort', [
  z.object({ sort: z.literal('relevance'), key: z.number().finite(), textHash: z.string().max(40), ...positionFields }),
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

/** Até 100 caracteres; só espaços conta como sem termo (AC-124). */
export const TEXT_MAX = 100;

// O Postgres recusa o caractere nulo num texto (erro 22021, que viraria 500): caracteres de
// controle no que o visitante digita são 400, como qualquer entrada inválida.
const isControl = (char: string) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f;
const noControl = <T extends z.ZodString>(schema: T) => schema.refine((value) => ![...value].some(isControl), 'Caractere inválido.');

export const listingQuerySchema = z
  .object({
    q: noControl(z.string())
      .trim()
      .max(TEXT_MAX, `Use no máximo ${TEXT_MAX} caracteres.`)
      .transform((text) => text || undefined)
      .optional(),
    category: noControl(z.string().min(1).max(80)).optional(),
    seller: noControl(z.string().min(1).max(80)).optional(),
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
    sort: z.enum(LISTING_SORTS, { error: `Use ${LISTING_SORTS.join(', ')}.` }).optional(),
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
  // Com termo, a ordem padrão é a relevância; sem termo, os mais novos (AC-123).
  .transform(({ sort, ...query }) => ({ ...query, sort: sort ?? (query.q ? 'relevance' : 'newest') }) as const)
  .refine(({ q, sort }) => sort !== 'relevance' || q !== undefined, {
    path: ['sort'],
    message: 'A relevância só existe com um termo de busca (q).',
  })
  .refine(({ cursor, sort, q }) => !cursor || (cursor.sort === sort && sameText(cursor, q)), {
    path: ['cursor'],
    message: INVALID_CURSOR,
  });

/** O cursor de relevância só vale para o mesmo termo (AC-125). */
function sameText(cursor: ListingPosition, q: string | undefined): boolean {
  return cursor.sort !== 'relevance' || (q !== undefined && cursor.textHash === textHashOf(q));
}

export type ListingQueryParams = z.output<typeof listingQuerySchema>;

const LISTING_QUERY: ApiQueryOptions[] = [
  { name: 'q', description: `Busca por texto, até ${TEXT_MAX} caracteres: título, categoria, loja e descrição; tolera acentos e erros de digitação.` },
  { name: 'category', description: 'Slug da categoria; inclui as subcategorias.' },
  { name: 'seller', description: 'Slug da loja.' },
  { name: 'size', description: 'Tamanhos separados por vírgula, ex.: P,M (qualquer um deles).' },
  { name: 'priceMin', type: 'integer', description: 'Em centavos.' },
  { name: 'priceMax', type: 'integer', description: 'Em centavos.' },
  { name: 'condition', enum: PRODUCT_CONDITIONS },
  { name: 'promo', type: 'boolean', description: 'Só com preço "de".' },
  { name: 'includeSoldOut', type: 'boolean', description: 'Inclui os esgotados, no fim da lista.' },
  { name: 'sort', enum: LISTING_SORTS, description: 'Padrão: relevance com q, newest sem q. relevance sem q: 400.' },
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

// ── Página do produto ─────────────────────────────────────────────────────────

const availabilityFields = {
  available: z.boolean(),
  lowStock: z.int().nullable().describe('1 ou 2 quando são as últimas unidades; nulo senão.'),
};

export const storefrontProductSchema = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    title: z.string(),
    description: z.string().describe('Texto puro, com as quebras de linha.'),
    condition: z.enum(PRODUCT_CONDITIONS),
    store: z.object({ slug: z.string(), name: z.string() }),
    category: z.object({
      path: z.array(z.object({ name: z.string(), slug: z.string() })).describe('Do departamento à categoria do produto.'),
      sizeType: sizeTypeSchema,
      sizeChart: sizeChartSchema.nullable(),
    }),
    images: z
      .array(z.object({ url: z.string().nullable(), alt: z.string(), color: z.string().nullable() }))
      .describe('Na ordem; a primeira é a capa. Sem cor, vale para todas.'),
    variants: z
      .array(
        z.object({
          id: z.uuid(),
          size: z.string(),
          color: z.string(),
          colorHex: z.string(),
          priceCents: z.int(),
          compareAtCents: z.int().nullable(),
          ...availabilityFields,
        }),
      )
      .describe('Na ordem dos tamanhos.'),
    soldOut: z.boolean(),
  })
  .meta({ id: 'StorefrontProduct' });

export type StorefrontProductResponse = z.output<typeof storefrontProductSchema>;

export function toStorefrontProduct(product: StorefrontProductDetail, publicUrl: PublicUrl): StorefrontProductResponse {
  const { path, sizeType, sizeChart } = product.category;
  return {
    id: product.id,
    slug: product.slug,
    title: product.title,
    description: product.description,
    condition: product.condition,
    store: { slug: product.store.slug, name: product.store.name },
    category: { path, sizeType, sizeChart },
    images: product.images.map(({ path: file, alt, color }) => ({ url: publicUrl(file), alt, color })),
    variants: product.variants.map(({ id, size, color, colorHex, priceCents, compareAtCents, free }) => ({
      id,
      size,
      color,
      colorHex,
      priceCents,
      compareAtCents,
      ...availabilityOf(free),
    })),
    soldOut: isSoldOut(product.variants),
  };
}

export const productAvailabilitySchema = z
  .object({ soldOut: z.boolean(), variants: z.array(z.object({ id: z.uuid(), ...availabilityFields })) })
  .meta({ id: 'ProductAvailability' });

export type ProductAvailabilityResponse = z.output<typeof productAvailabilitySchema>;

export function toAvailability(stock: readonly VariantStock[]): ProductAvailabilityResponse {
  return { soldOut: isSoldOut(stock), variants: stock.map(({ id, free }) => ({ id, ...availabilityOf(free) })) };
}

// ── Lojas ─────────────────────────────────────────────────────────────────────

export const storeProfileSchema = z
  .object({
    slug: z.string(),
    name: z.string(),
    bio: z.string(),
    instagram: z.string().nullable(),
    joinedAt: z.iso.datetime().nullable().describe('Quando a loja foi aprovada.'),
  })
  .meta({ id: 'StoreProfile' });

export const storeSummarySchema = z
  .object({ slug: z.string(), name: z.string(), bio: z.string(), productCount: z.int().describe('Produtos à venda agora.') })
  .meta({ id: 'StoreSummary' });

export type StoreProfileResponse = z.output<typeof storeProfileSchema>;
export type StoreSummaryResponse = z.output<typeof storeSummarySchema>;

/** Campo a campo: a loja tem documento, chave Pix e comissão, que nunca saem daqui (AC-107). */
export function toStoreProfile({ slug, name, bio, instagram, joinedAt }: StoreProfile): StoreProfileResponse {
  return { slug, name, bio, instagram, joinedAt: joinedAt?.toISOString() ?? null };
}

export function toStoreSummary({ slug, name, bio, productCount }: StoreSummary): StoreSummaryResponse {
  return { slug, name, bio, productCount };
}
