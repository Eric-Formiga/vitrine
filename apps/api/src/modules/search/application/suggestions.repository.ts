import type { SuggestionTerm } from '../domain/suggestion-term.js';

export interface ProductSuggestion {
  id: string;
  slug: string;
  title: string;
  store: { slug: string; name: string };
  /** Caminho da capa no Storage; nulo sem foto. */
  coverPath: string | null;
  /** Preço da variante mais barata, em centavos. */
  priceCents: number;
  compareAtCents: number | null;
}

export interface CategorySuggestion {
  name: string;
  slug: string;
}

// Porta: o caso de uso depende disto, não do Prisma.
export interface SuggestionsRepository {
  /** Produtos à venda (ativos, de loja aprovada, com variante disponível), os mais relevantes primeiro. */
  products(term: SuggestionTerm, limit: number): Promise<ProductSuggestion[]>;
  /** Categorias ativas cujo nome, sem acentos, tem uma palavra começando pelo termo. */
  categories(term: SuggestionTerm, limit: number): Promise<CategorySuggestion[]>;
}

export const SUGGESTIONS_REPOSITORY = Symbol('SUGGESTIONS_REPOSITORY');
