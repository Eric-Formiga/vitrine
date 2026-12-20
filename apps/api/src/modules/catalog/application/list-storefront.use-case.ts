import { Inject, Injectable } from '@nestjs/common';

import { descendantIds } from '../domain/category.js';
import { CategoryNotFoundError } from '../domain/category-errors.js';
import { type ListingFilters, type ListingPage, type ListingPosition, type ListingSort, pageOf } from '../domain/storefront.js';
import { CATEGORY_REPOSITORY, type CategoryRepository } from './category.repository.js';
import { STOREFRONT_REPOSITORY, type StorefrontRepository } from './storefront.repository.js';

export interface ListStorefrontInput {
  categorySlug?: string;
  filters: Omit<ListingFilters, 'categoryIds'>;
  sort: ListingSort;
  after: ListingPosition | null;
  limit: number;
}

// AC-087 a AC-093: os produtos à venda, com filtros, ordenação e cursor.
@Injectable()
export class ListStorefrontUseCase {
  constructor(
    @Inject(STOREFRONT_REPOSITORY) private readonly storefront: StorefrontRepository,
    @Inject(CATEGORY_REPOSITORY) private readonly categories: CategoryRepository,
  ) {}

  async execute({ categorySlug, filters, sort, after, limit }: ListStorefrontInput): Promise<ListingPage> {
    const categoryIds = categorySlug === undefined ? undefined : await this.branchOf(categorySlug);
    const found = await this.storefront.list({ filters: { ...filters, categoryIds }, sort, after, take: limit + 1 });
    return pageOf(found, limit, sort);
  }

  /** A categoria e todas as descendentes ativas (AC-088). */
  private async branchOf(slug: string): Promise<string[]> {
    const active = (await this.categories.findAll()).filter((category) => category.archivedAt === null);
    const root = active.find((category) => category.slug === slug);
    if (!root) throw new CategoryNotFoundError();
    return [root.id, ...descendantIds(active, root.id)];
  }
}
