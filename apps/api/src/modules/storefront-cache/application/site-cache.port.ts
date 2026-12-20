// Porta do cache do site: a API pede para limpar etiquetas, sem saber que é o Next.
export interface SiteCache {
  /** Lança se o site não confirmar: a fila tenta de novo. */
  revalidate(tags: readonly string[]): Promise<void>;
}

export const SITE_CACHE = Symbol('SITE_CACHE');

/** Onde está o slug da loja (as páginas do site são endereçadas por ele). */
export interface StoreSlugs {
  slugOf(sellerId: string): Promise<string | null>;
}

export const STORE_SLUGS = Symbol('STORE_SLUGS');
