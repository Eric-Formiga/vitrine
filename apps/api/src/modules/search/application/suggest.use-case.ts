import { Inject, Injectable } from '@nestjs/common';

import { parseSuggestionTerm, SUGGESTION_CATEGORY_LIMIT, SUGGESTION_PRODUCT_LIMIT } from '../domain/suggestion-term.js';
import {
  type CategorySuggestion,
  type ProductSuggestion,
  SUGGESTIONS_REPOSITORY,
  type SuggestionsRepository,
} from './suggestions.repository.js';

export interface Suggestions {
  products: ProductSuggestion[];
  categories: CategorySuggestion[];
}

// AC-130: sugestões enquanto a pessoa digita. Com menos de 2 letras a resposta é vazia e o
// banco nem é consultado; as duas listas saem de consultas independentes, feitas juntas.
@Injectable()
export class SuggestUseCase {
  constructor(@Inject(SUGGESTIONS_REPOSITORY) private readonly suggestions: SuggestionsRepository) {}

  async execute(text: string): Promise<Suggestions> {
    const term = parseSuggestionTerm(text);
    if (!term) return { products: [], categories: [] };
    const [products, categories] = await Promise.all([
      this.suggestions.products(term, SUGGESTION_PRODUCT_LIMIT),
      this.suggestions.categories(term, SUGGESTION_CATEGORY_LIMIT),
    ]);
    return { products, categories };
  }
}
