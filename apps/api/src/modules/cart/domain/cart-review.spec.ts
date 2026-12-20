import { describe, expect, it } from 'vitest';

import { type CartLine, reviewCart } from './cart-review.js';

const line = (n: number, over: Partial<CartLine> = {}): CartLine => ({
  itemId: `i${n}`, variantId: `v${n}`, productSlug: `p${n}`, title: `Produto ${n}`, coverPath: null, size: 'M', color: 'Preto',
  store: { id: 's1', slug: 'loja-ana', name: 'Loja Ana' }, priceCents: 1000, compareAtCents: null, priceSeenCents: 1000,
  quantity: 1, free: 10, sellable: true, addedAt: new Date(Date.UTC(2026, 0, n)), ...over,
});

describe('leitura conferida do carrinho', () => {
  it('AC-143: agrupa por loja e soma só os disponíveis @spec:AC-143', () => {
    const r = reviewCart([
      line(1, { quantity: 2 }),
      line(2, { store: { id: 's2', slug: 'loja-bia', name: 'Loja Bia' }, priceCents: 500, priceSeenCents: 500 }),
      line(3, { quantity: 3 }),
    ]);
    expect(r.groups.map((g) => [g.store.slug, g.items.map((i) => i.itemId), g.subtotalCents])).toEqual([
      ['loja-ana', ['i1', 'i3'], 5000],
      ['loja-bia', ['i2'], 500],
    ]);
    expect([r.itemCount, r.subtotalCents, r.updates]).toEqual([3, 5500, []]);
  });

  it('AC-144: preço mudado, indisponível e quantidade ajustada @spec:AC-144', () => {
    const r = reviewCart([
      line(1, { priceSeenCents: 800 }),
      line(2, { sellable: false }),
      line(3, { quantity: 5, free: 2 }),
      line(4, { free: 0 }),
    ]);
    const [subiu, saiu, ajustado, esgotado] = r.groups[0]!.items;
    expect(subiu?.priceChanged).toEqual({ fromCents: 800, toCents: 1000 });
    expect([saiu?.available, saiu?.totalCents, saiu?.priceChanged]).toEqual([false, 0, null]);
    expect([ajustado?.quantity, ajustado?.adjusted, ajustado?.totalCents]).toEqual([2, true, 2000]);
    expect(esgotado?.available).toBe(false);
    expect(r.subtotalCents).toBe(3000);
    expect(r.updates).toEqual([
      { itemId: 'i1', quantity: 1, priceSeenCents: 1000 },
      { itemId: 'i3', quantity: 2, priceSeenCents: 1000 },
    ]);
  });
});
