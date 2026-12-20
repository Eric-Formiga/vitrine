import { Inject, Injectable } from '@nestjs/common';

import { ProductNotFoundError } from '../domain/product-errors.js';
import type { VariantStock } from '../domain/storefront.js';
import { STOREFRONT_REPOSITORY, type StorefrontRepository } from './storefront.repository.js';

// AC-101: lida do banco a cada pedido, para a página em cache mostrar o estoque de agora.
@Injectable()
export class GetAvailabilityUseCase {
  constructor(@Inject(STOREFRONT_REPOSITORY) private readonly storefront: StorefrontRepository) {}

  async execute(productId: string): Promise<VariantStock[]> {
    const stock = await this.storefront.findStock(productId);
    if (!stock) throw new ProductNotFoundError();
    return stock;
  }
}
