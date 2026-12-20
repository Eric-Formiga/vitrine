// O que o visitante vê do catálogo (feature vitrine): regras puras, sem Nest nem banco.
// Visível = produto ACTIVE de loja APPROVED. Disponível = variante ativa com estoque
// maior que o reservado; produto sem nenhuma está esgotado.
import type { ProductCondition } from './product.js';
import { SIZE_GRID } from './size-grid.js';

export const LISTING_SORTS = ['newest', 'price_asc', 'price_desc'] as const;
export type ListingSort = (typeof LISTING_SORTS)[number];

export const PAGE_SIZE = 24;

/** Todos os tamanhos que existem, de qualquer tipo de categoria. */
export const ALL_SIZES: readonly string[] = Object.values(SIZE_GRID).flat();

/** Tamanho, preço, promoção e disponibilidade valem para a MESMA variante (AC-089). */
export interface ListingFilters {
  /** A categoria pedida e as descendentes ativas. */
  categoryIds?: readonly string[];
  sellerSlug?: string;
  condition?: ProductCondition;
  sizes: readonly string[];
  priceMinCents?: number;
  priceMaxCents?: number;
  promo: boolean;
  includeSoldOut: boolean;
}

/**
 * O lugar de um item na ordem da lista. A próxima página começa logo depois dele, e não
 * "24 itens adiante": um produto publicado no meio não faz nada repetir (AC-092).
 */
export interface ListingPosition {
  sort: ListingSort;
  soldOut: boolean;
  /** Data de publicação (ISO) ou menor preço (centavos), conforme a ordenação. */
  key: string | number;
  id: string;
}

export interface ListingItem {
  id: string;
  slug: string;
  title: string;
  condition: ProductCondition;
  store: { slug: string; name: string };
  coverPath: string | null;
  /** Preço da variante ativa mais barata, e o preço "de" dela. */
  priceCents: number;
  compareAtCents: number | null;
  soldOut: boolean;
  publishedAt: Date;
}

export interface ListingPage {
  items: ListingItem[];
  next: ListingPosition | null;
}

export function positionOf(item: ListingItem, sort: ListingSort): ListingPosition {
  const key = sort === 'newest' ? item.publishedAt.toISOString() : item.priceCents;
  return { sort, soldOut: item.soldOut, key, id: item.id };
}

/** Monta a página a partir de `limit + 1` itens: o item a mais só diz se há próxima. */
export function pageOf(found: readonly ListingItem[], limit: number, sort: ListingSort): ListingPage {
  const items = found.slice(0, limit);
  const last = items.at(-1);
  return { items, next: last && found.length > limit ? positionOf(last, sort) : null };
}
