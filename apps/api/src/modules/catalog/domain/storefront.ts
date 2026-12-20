import { createHash } from 'node:crypto';

// O que o visitante vê do catálogo (feature vitrine): regras puras, sem Nest nem banco.
// Visível = produto ACTIVE de loja APPROVED. Disponível = variante ativa com estoque
// maior que o reservado; produto sem nenhuma está esgotado.
import type { Category, SizeType } from './category.js';
import type { ProductCondition } from './product.js';
import type { SizeChart } from './size-chart.js';
import { SIZE_GRID, sizeIndex } from './size-grid.js';

export const LISTING_SORTS = ['newest', 'price_asc', 'price_desc', 'relevance'] as const;
export type ListingSort = (typeof LISTING_SORTS)[number];

export const PAGE_SIZE = 24;

/** Todos os tamanhos que existem, de qualquer tipo de categoria. */
export const ALL_SIZES: readonly string[] = Object.values(SIZE_GRID).flat();

/** Abaixo disto, os de título parecido entram na busca (erros de digitação, AC-122). */
export const FUZZY_BELOW = 5;

/** Tamanho, preço, promoção e disponibilidade valem para a MESMA variante (AC-089). */
export interface ListingFilters {
  /** O que o visitante escreveu na busca (feature busca); sem termo, não há relevância. */
  text?: string;
  /** A categoria pedida e as descendentes ativas. */
  categoryIds?: readonly string[];
  /** Slugs das lojas; qualquer uma delas (ASM-044). */
  sellerSlugs: readonly string[];
  /** Famílias da paleta base (AC-127); valem para a mesma variante. */
  colors: readonly string[];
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
  /** Data de publicação (ISO), menor preço (centavos) ou nota de relevância, conforme a ordenação. */
  key: string | number;
  id: string;
  /** Na relevância: resumo do termo, para o cursor não valer em outra busca (AC-125). */
  textHash?: string;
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
  /** Nota de relevância; só existe quando há termo. */
  score?: number;
}

export interface ListingPage {
  items: ListingItem[];
  next: ListingPosition | null;
  /** Só na primeira página, quando pedidas (AC-129). */
  facets?: ListingFacets;
}

/** Cada opção com quantos produtos a listagem teria ao marcá-la (AC-128). */
export interface FacetOption {
  value: string;
  label: string;
  count: number;
}

export interface ListingFacets {
  size: FacetOption[];
  color: FacetOption[];
  seller: FacetOption[];
  condition: FacetOption[];
}

export type FacetDimension = keyof ListingFacets;

/** Acrescenta, com zero, as opções marcadas que a contagem não trouxe (AC-128). */
export function withSelected(options: readonly FacetOption[], selected: readonly string[], label: (value: string) => string): FacetOption[] {
  const missing = selected.filter((value) => !options.some((option) => option.value === value));
  return [...options, ...missing.map((value) => ({ value, label: label(value), count: 0 }))];
}

const KEY_OF: Record<ListingSort, (item: ListingItem) => string | number> = {
  newest: (item) => item.publishedAt.toISOString(),
  price_asc: (item) => item.priceCents,
  price_desc: (item) => item.priceCents,
  relevance: (item) => item.score ?? 0,
};

export function positionOf(item: ListingItem, sort: ListingSort, textHash?: string): ListingPosition {
  const position: ListingPosition = { sort, soldOut: item.soldOut, key: KEY_OF[sort](item), id: item.id };
  return sort === 'relevance' ? { ...position, textHash } : position;
}

/** Monta a página a partir de `limit + 1` itens: o item a mais só diz se há próxima. */
export function pageOf(found: readonly ListingItem[], limit: number, sort: ListingSort, textHash?: string): ListingPage {
  const items = found.slice(0, limit);
  const last = items.at(-1);
  return { items, next: last && found.length > limit ? positionOf(last, sort, textHash) : null };
}

/** O termo como a busca o compara: sem espaços sobrando e sem diferença de maiúsculas. */
export function normalizeText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Resumo do termo, guardado no cursor de relevância: o cursor só vale para a mesma busca (AC-125). */
export function textHashOf(text: string): string {
  return createHash('sha256').update(normalizeText(text)).digest('base64url').slice(0, 12);
}

// ── Página do produto ─────────────────────────────────────────────────────────

/** Até quantas unidades o visitante é avisado de que está acabando (spec 03 H5). */
const LOW_STOCK = 2;

export interface Availability {
  available: boolean;
  /** 1 ou 2 quando são as últimas; nulo senão. A quantidade exata nunca sai (ASM-035). */
  lowStock: number | null;
}

/** `free` é o estoque menos o reservado. */
export function availabilityOf(free: number): Availability {
  return { available: free > 0, lowStock: free > 0 && free <= LOW_STOCK ? free : null };
}

export interface VariantStock {
  id: string;
  free: number;
}

export interface StorefrontVariant extends VariantStock {
  size: string;
  color: string;
  colorHex: string;
  priceCents: number;
  compareAtCents: number | null;
}

export interface StorefrontProduct {
  id: string;
  slug: string;
  title: string;
  description: string;
  condition: ProductCondition;
  categoryId: string;
  store: { slug: string; name: string };
  /** Na ordem; a primeira é a capa. `color` nulo vale para todas as cores. */
  images: { path: string; alt: string; color: string | null }[];
  variants: StorefrontVariant[];
}

export interface StorefrontProductDetail extends StorefrontProduct {
  category: CategoryContext;
}

export const isSoldOut = (variants: readonly VariantStock[]): boolean => variants.every(({ free }) => free <= 0);

/** Na ordem dos tamanhos da categoria e, dentro de cada um, por cor. */
export function sortVariants(variants: readonly StorefrontVariant[], sizeType: SizeType): StorefrontVariant[] {
  return variants.toSorted(
    (a, b) => sizeIndex(sizeType, a.size) - sizeIndex(sizeType, b.size) || a.color.localeCompare(b.color, 'pt-BR'),
  );
}

export interface CategoryContext {
  /** Do departamento até a categoria do produto, só com as ativas: as outras não têm página (ASM-034). */
  path: { name: string; slug: string }[];
  sizeType: SizeType;
  sizeChart: SizeChart | null;
}

export function categoryContextOf(categories: readonly Category[], id: string): CategoryContext {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const leaf = byId.get(id);
  if (!leaf) throw new Error(`Categoria ${id} não está na árvore.`);

  const path: CategoryContext['path'] = [];
  for (let node: Category | undefined = leaf; node; node = node.parentId ? byId.get(node.parentId) : undefined) {
    if (node.archivedAt === null) path.unshift({ name: node.name, slug: node.slug });
  }
  return { path, sizeType: leaf.sizeType, sizeChart: leaf.sizeChart };
}

// ── Lojas ─────────────────────────────────────────────────────────────────────

export interface StoreProfile {
  slug: string;
  name: string;
  bio: string;
  instagram: string | null;
  joinedAt: Date | null;
}

export interface StoreSummary {
  slug: string;
  name: string;
  bio: string;
  /** Quantos produtos estão à venda agora (visíveis e disponíveis). */
  productCount: number;
}
