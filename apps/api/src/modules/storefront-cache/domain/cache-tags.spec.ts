import { describe, expect, it } from 'vitest';

import { availabilityFlipped, tagsFor } from './cache-tags.js';

describe('etiquetas do cache do site', () => {
  it('AC-112: cada mudança limpa as listas e as páginas dela @spec:AC-112', () => {
    expect(tagsFor({ kind: 'product', productId: 'p1', sellerId: 's1' }, 'loja-ana')).toEqual([
      'catalog',
      'product:p1',
      'store:loja-ana',
    ]);
    expect(tagsFor({ kind: 'store', sellerId: 's1' }, 'loja-ana')).toEqual([
      'catalog',
      'store:loja-ana',
    ]);
    expect(tagsFor({ kind: 'categories' }, null)).toEqual(['catalog', 'categories']);
    expect(tagsFor({ kind: 'product', productId: 'p1', sellerId: 's1' }, null)).toEqual([
      'catalog',
      'product:p1',
    ]);
  });

  it('AC-115: só a passagem por zero muda o que o visitante vê @spec:AC-115', () => {
    expect([
      availabilityFlipped(10, 7),
      availabilityFlipped(7, 0),
      availabilityFlipped(0, 5),
      availabilityFlipped(0, 0),
    ]).toEqual([false, true, true, false]);
  });
});
