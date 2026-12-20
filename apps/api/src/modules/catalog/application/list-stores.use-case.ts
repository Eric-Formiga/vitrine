import { Inject, Injectable } from '@nestjs/common';

import { SellerNotFoundError } from '../../sellers/domain/seller-errors.js';
import type { StoreProfile, StoreSummary } from '../domain/storefront.js';
import { STOREFRONT_REPOSITORY, type StorefrontRepository } from './storefront.repository.js';

// AC-107 e AC-110: as lojas como o visitante as vê.
@Injectable()
export class ListStoresUseCase {
  constructor(@Inject(STOREFRONT_REPOSITORY) private readonly storefront: StorefrontRepository) {}

  list(): Promise<StoreSummary[]> {
    return this.storefront.listStores();
  }

  async get(slug: string): Promise<StoreProfile> {
    const store = await this.storefront.findStore(slug);
    if (!store) throw new SellerNotFoundError();
    return store;
  }
}
