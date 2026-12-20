import { describe, expect, it } from 'vitest';

import type { SuggestionTerm } from '../domain/suggestion-term.js';
import { SuggestUseCase } from './suggest.use-case.js';
import type { CategorySuggestion, ProductSuggestion, SuggestionsRepository } from './suggestions.repository.js';

class RecordingRepository implements SuggestionsRepository {
  calls: { kind: 'products' | 'categories'; words: readonly string[]; limit: number }[] = [];

  async products({ words }: SuggestionTerm, limit: number): Promise<ProductSuggestion[]> {
    this.calls.push({ kind: 'products', words, limit });
    return [];
  }

  async categories({ words }: SuggestionTerm, limit: number): Promise<CategorySuggestion[]> {
    this.calls.push({ kind: 'categories', words, limit });
    return [];
  }
}

describe('SuggestUseCase', () => {
  // E: com menos de 2 letras a resposta vem vazia, sem consultar o banco
  it.each(['', ' ', 'v', ' v ', '&', '%', '* '])('AC-130: %j não consulta o banco e responde vazio @spec:AC-130', async (text) => {
    const repository = new RecordingRepository();

    const result = await new SuggestUseCase(repository).execute(text);

    expect(result).toEqual({ products: [], categories: [] });
    expect(repository.calls).toEqual([]);
  });

  it('AC-130: com 2 letras ou mais consulta produtos (até 6) e categorias (até 3) @spec:AC-130', async () => {
    const repository = new RecordingRepository();

    await new SuggestUseCase(repository).execute('  Vestido  Mid ');

    expect(repository.calls.toSorted((a, b) => a.kind.localeCompare(b.kind))).toEqual([
      { kind: 'categories', words: ['Vestido', 'Mid'], limit: 3 },
      { kind: 'products', words: ['Vestido', 'Mid'], limit: 6 },
    ]);
  });
});
