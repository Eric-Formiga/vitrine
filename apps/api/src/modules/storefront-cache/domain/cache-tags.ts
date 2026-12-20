// Etiquetas do cache das páginas do site (feature vitrine). A página guarda os dados com
// elas, e a API pede ao site para limpar as que mudaram. Uma etiqueta só para todas as
// listas (`catalog`) é simples e barata com o tamanho deste catálogo.

/** O que mudou no catálogo, como o caso de uso sabe dizer. */
export type CatalogChange =
  | { kind: 'product'; productId: string; sellerId: string }
  | { kind: 'store'; sellerId: string }
  | { kind: 'categories' };

export const CATALOG_TAG = 'catalog';
export const CATEGORIES_TAG = 'categories';
export const productTag = (productId: string) => `product:${productId}`;
export const storeTag = (storeSlug: string) => `store:${storeSlug}`;

/** As etiquetas a limpar; o slug da loja já resolvido, nulo se ela não existe mais. */
export function tagsFor(change: CatalogChange, storeSlug: string | null): string[] {
  const store = storeSlug ? [storeTag(storeSlug)] : [];
  switch (change.kind) {
    case 'product':
      return [CATALOG_TAG, productTag(change.productId), ...store];
    case 'store':
      return [CATALOG_TAG, ...store];
    case 'categories':
      return [CATALOG_TAG, CATEGORIES_TAG];
  }
}

/** O estoque livre passou de zero para mais, ou o contrário: muda o que o visitante vê (AC-115). */
export function availabilityFlipped(previousFree: number, currentFree: number): boolean {
  return previousFree > 0 !== currentFree > 0;
}
