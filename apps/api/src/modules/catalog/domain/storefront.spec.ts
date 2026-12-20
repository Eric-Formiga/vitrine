import { describe, expect, it } from 'vitest';

import { availabilityOf, type ListingItem, pageOf, positionOf, textHashOf } from './storefront.js';

const item = (n: number): ListingItem => ({
  id: `id-${n}`,
  slug: `produto-${n}`,
  title: `Produto ${n}`,
  condition: 'NEW',
  store: { slug: 'loja', name: 'Loja' },
  coverPath: null,
  priceCents: n * 100,
  compareAtCents: null,
  soldOut: n === 3,
  publishedAt: new Date(Date.UTC(2026, 0, n)),
});

describe('página da listagem', () => {
  it('AC-092: só há próxima página quando sobra item além do limite @spec:AC-092', () => {
    const tres = [item(1), item(2), item(3)];

    expect(pageOf(tres, 2, 'price_asc')).toEqual({
      items: [tres[0], tres[1]],
      next: { sort: 'price_asc', soldOut: false, key: 200, id: 'id-2' },
    });
    expect(pageOf(tres, 3, 'price_asc').next).toBeNull();
    expect(pageOf([], 3, 'newest')).toEqual({ items: [], next: null });
  });

  it('AC-093: a posição guarda a data nos mais novos, o preço nas outras e se está esgotado @spec:AC-093', () => {
    expect(positionOf(item(3), 'newest')).toEqual({ sort: 'newest', soldOut: true, key: '2026-01-03T00:00:00.000Z', id: 'id-3' });
    expect(positionOf(item(3), 'price_desc').key).toBe(300);
  });
});

describe('disponibilidade de uma variante', () => {
  it('AC-101: só 1 ou 2 livres viram "últimas", e nunca a quantidade exata @spec:AC-101', () => {
    expect([-1, 0, 1, 2, 3, 40].map(availabilityOf)).toEqual([
      { available: false, lowStock: null },
      { available: false, lowStock: null },
      { available: true, lowStock: 1 },
      { available: true, lowStock: 2 },
      { available: true, lowStock: null },
      { available: true, lowStock: null },
    ]);
  });
});

describe('cursor da relevância', () => {
  it('AC-125: o resumo do termo ignora espaços e maiúsculas, mas não outro termo @spec:AC-125', () => {
    expect(textHashOf('  Vestido   MIDI ')).toBe(textHashOf('vestido midi'));
    expect(textHashOf('vestido midi')).not.toBe(textHashOf('vestido'));
    expect(textHashOf('vestido')).toMatch(/^[\w-]{12}$/);
    expect(positionOf({ ...item(1), score: 20.5 }, 'relevance', 'abc')).toEqual({
      sort: 'relevance', soldOut: false, key: 20.5, id: 'id-1', textHash: 'abc',
    });
  });
});
