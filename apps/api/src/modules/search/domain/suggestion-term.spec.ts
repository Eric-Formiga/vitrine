import { describe, expect, it } from 'vitest';

import { parseSuggestionTerm, phraseOf, prefixQuery } from './suggestion-term.js';

describe('termo das sugestões', () => {
  it('menos de 2 letras não vira termo', () => {
    expect(parseSuggestionTerm('')).toBeNull();
    expect(parseSuggestionTerm('   ')).toBeNull();
    expect(parseSuggestionTerm('v')).toBeNull();
    expect(parseSuggestionTerm(' v ')).toBeNull();
    expect(parseSuggestionTerm('&')).toBeNull();
    expect(parseSuggestionTerm('v&')).toBeNull();
  });

  it('2 letras já valem, e números também', () => {
    expect(parseSuggestionTerm('ve')?.words).toEqual(['ve']);
    expect(parseSuggestionTerm('34')?.words).toEqual(['34']);
  });

  it('só letras e números chegam às palavras, em qualquer idioma e com acento', () => {
    // Cinco palavras no máximo: o resto da frase não entra na consulta.
    expect(parseSuggestionTerm("vest'ido & (mi:d*i) | !x <-> y\\ 100% a_b")?.words).toEqual(['vest', 'ido', 'mi', 'd', 'i']);
    expect(parseSuggestionTerm('Calça  Ateliê')?.words).toEqual(['Calça', 'Ateliê']);
  });

  it('a monta o prefixo palavra a palavra, sem nenhum operador vindo do visitante', () => {
    const term = parseSuggestionTerm("vest & ') OR 1=1 --")!;
    expect(prefixQuery(term)).toBe('vest:*AB & OR:*AB & 1:*AB & 1:*AB');
    expect(prefixQuery(term)).not.toMatch(/['"()|!<>\\%_]/);
    expect(phraseOf(term)).toBe('vest OR 1 1');
  });
});
