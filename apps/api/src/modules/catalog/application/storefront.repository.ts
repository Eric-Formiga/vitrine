import type {
  FacetDimension,
  FacetOption,
  ListingFilters,
  ListingItem,
  ListingPosition,
  ListingSort,
  StorefrontProduct,
  StoreProfile,
  StoreSummary,
  VariantStock,
} from '../domain/storefront.js';

export interface ListingQuery {
  filters: ListingFilters;
  sort: ListingSort;
  /** Só o que vem depois deste lugar na ordem. */
  after: ListingPosition | null;
  take: number;
  /** Inclui os de título parecido (erros de digitação). Só faz sentido com termo. */
  fuzzy?: boolean;
}

// Porta de leitura do visitante, separada da do vendedor: daqui só sai o que é visível.
export interface StorefrontRepository {
  /** Disponíveis primeiro e, dentro de cada grupo, na ordem pedida. */
  list(query: ListingQuery): Promise<ListingItem[]>;
  /** Contagem de uma dimensão, com todos os filtros menos o dela (AC-128). */
  facet(dimension: FacetDimension, filters: ListingFilters, fuzzy: boolean): Promise<FacetOption[]>;
  /** O produto visível, com as variantes ativas; nulo se não estiver à venda (AC-100). */
  findProduct(storeSlug: string, productSlug: string): Promise<StorefrontProduct | null>;
  /** O estoque livre das variantes ativas de um produto visível; nulo se não estiver à venda. */
  findStock(productId: string): Promise<VariantStock[] | null>;
  /** A loja aprovada; nulo para as outras situações. */
  findStore(slug: string): Promise<StoreProfile | null>;
  /** Lojas aprovadas com pelo menos um produto à venda, por nome. */
  listStores(): Promise<StoreSummary[]>;
}

export const STOREFRONT_REPOSITORY = Symbol('STOREFRONT_REPOSITORY');
