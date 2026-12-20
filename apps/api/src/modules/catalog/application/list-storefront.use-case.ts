import { Inject, Injectable } from '@nestjs/common';

import { RequestValidationError } from '../../../shared/errors/domain-error.js';
import { descendantIds } from '../domain/category.js';
import { CategoryNotFoundError } from '../domain/category-errors.js';
import { COLOR_FAMILIES, colorFamilyOf } from '../domain/color-family.js';
import {
  ALL_SIZES,
  type FacetDimension,
  type FacetOption,
  FUZZY_BELOW,
  type ListingFacets,
  type ListingFilters,
  type ListingPage,
  type ListingPosition,
  type ListingSort,
  pageOf,
  textHashOf,
  withSelected,
} from '../domain/storefront.js';
import { CATEGORY_REPOSITORY, type CategoryRepository } from './category.repository.js';
import { STOREFRONT_REPOSITORY, type StorefrontRepository } from './storefront.repository.js';

export interface ListStorefrontInput {
  categorySlug?: string;
  filters: Omit<ListingFilters, 'categoryIds'>;
  sort: ListingSort;
  after: ListingPosition | null;
  limit: number;
  /** Pedir as contagens; só valem na primeira página (AC-129). */
  facets?: boolean;
}

// AC-087 a AC-093: os produtos à venda, com filtros, ordenação e cursor.
@Injectable()
export class ListStorefrontUseCase {
  constructor(
    @Inject(STOREFRONT_REPOSITORY) private readonly storefront: StorefrontRepository,
    @Inject(CATEGORY_REPOSITORY) private readonly categories: CategoryRepository,
  ) {}

  async execute({ categorySlug, filters, sort, after, limit, facets = false }: ListStorefrontInput): Promise<ListingPage> {
    const categoryIds = categorySlug === undefined ? undefined : await this.branchOf(categorySlug);
    await this.assertKnownStores(filters.sellerSlugs);
    const all = { ...filters, categoryIds };
    const fuzzy = all.text ? await this.needsFuzzy(all, sort) : false;
    const found = await this.storefront.list({ filters: all, sort, after, take: limit + 1, fuzzy });
    const page = pageOf(found, limit, sort, all.text && textHashOf(all.text));
    return facets && !after ? { ...page, facets: await this.facetsOf(all, fuzzy) } : page;
  }

  /** As quatro contagens, cada uma sem o próprio filtro, com as marcadas mesmo em zero (AC-128). */
  private async facetsOf(filters: ListingFilters, fuzzy: boolean): Promise<ListingFacets> {
    const count = (dimension: FacetDimension) => this.storefront.facet(dimension, filters, fuzzy);
    const [size, color, seller, condition] = await Promise.all([count('size'), count('color'), count('seller'), count('condition')]);
    return {
      size: inOrder(withSelected(size, filters.sizes, (value) => value), ALL_SIZES),
      color: inOrder(
        withSelected(color, filters.colors, (value) => value).map((option) => ({ ...option, label: colorFamilyOf(option.value)?.label ?? option.value })),
        COLOR_FAMILIES.map((family) => family.value),
      ),
      seller: withSelected(seller, filters.sellerSlugs, (value) => value).toSorted((a, b) => a.label.localeCompare(b.label, 'pt-BR')),
      condition: inOrder(withSelected(condition, filters.condition ? [filters.condition] : [], (value) => value), ['NEW', 'USED']).map(
        (option) => ({ ...option, label: CONDITION_LABEL[option.value] ?? option.value }),
      ),
    };
  }

  /** Loja desconhecida (ou que não está aprovada) no filtro é entrada inválida (AC-127). */
  private async assertKnownStores(slugs: readonly string[]): Promise<void> {
    const found = await Promise.all(slugs.map((slug) => this.storefront.findStore(slug)));
    const unknown = slugs.filter((_, i) => !found[i]);
    if (unknown.length > 0) throw new RequestValidationError([{ field: 'seller', message: `Loja desconhecida: ${unknown.join(', ')}.` }]);
  }

  /** Os de título parecido só entram quando os que casam de verdade são poucos (AC-122). */
  private async needsFuzzy(filters: ListingFilters, sort: ListingSort): Promise<boolean> {
    const exact = await this.storefront.list({ filters, sort, after: null, take: FUZZY_BELOW });
    return exact.length < FUZZY_BELOW;
  }

  /** A categoria e todas as descendentes ativas (AC-088). */
  private async branchOf(slug: string): Promise<string[]> {
    const active = (await this.categories.findAll()).filter((category) => category.archivedAt === null);
    const root = active.find((category) => category.slug === slug);
    if (!root) throw new CategoryNotFoundError();
    return [root.id, ...descendantIds(active, root.id)];
  }
}


const CONDITION_LABEL: Record<string, string> = { NEW: 'Novo', USED: 'Usado' };

/** Na ordem de uma lista conhecida (tamanhos da grade, cores da paleta); o que faltar vai ao fim. */
function inOrder(options: readonly FacetOption[], order: readonly string[]): FacetOption[] {
  const rank = (value: string) => (order.includes(value) ? order.indexOf(value) : order.length);
  return options.toSorted((a, b) => rank(a.value) - rank(b.value));
}
