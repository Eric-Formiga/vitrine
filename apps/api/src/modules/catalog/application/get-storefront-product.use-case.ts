import { Inject, Injectable } from '@nestjs/common';

import { ProductNotFoundError } from '../domain/product-errors.js';
import { categoryContextOf, sortVariants, type StorefrontProductDetail } from '../domain/storefront.js';
import { CATEGORY_REPOSITORY, type CategoryRepository } from './category.repository.js';
import { STOREFRONT_REPOSITORY, type StorefrontRepository } from './storefront.repository.js';

// AC-099 e AC-100: o produto pela loja e pelo slug; o que não está à venda é 404.
@Injectable()
export class GetStorefrontProductUseCase {
  constructor(
    @Inject(STOREFRONT_REPOSITORY) private readonly storefront: StorefrontRepository,
    @Inject(CATEGORY_REPOSITORY) private readonly categories: CategoryRepository,
  ) {}

  async execute(storeSlug: string, productSlug: string): Promise<StorefrontProductDetail> {
    const product = await this.storefront.findProduct(storeSlug, productSlug);
    if (!product) throw new ProductNotFoundError();

    const category = categoryContextOf(await this.categories.findAll(), product.categoryId);
    return { ...product, variants: sortVariants(product.variants, category.sizeType), category };
  }
}
