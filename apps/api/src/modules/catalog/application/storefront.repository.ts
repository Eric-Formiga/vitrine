import type { ListingFilters, ListingItem, ListingPosition, ListingSort } from '../domain/storefront.js';

export interface ListingQuery {
  filters: ListingFilters;
  sort: ListingSort;
  /** Só o que vem depois deste lugar na ordem. */
  after: ListingPosition | null;
  take: number;
}

// Porta de leitura do visitante, separada da do vendedor: daqui só sai o que é visível.
export interface StorefrontRepository {
  /** Disponíveis primeiro e, dentro de cada grupo, na ordem pedida. */
  list(query: ListingQuery): Promise<ListingItem[]>;
}

export const STOREFRONT_REPOSITORY = Symbol('STOREFRONT_REPOSITORY');
