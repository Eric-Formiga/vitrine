import { describe, expect, it } from 'vitest';

import { quoteShipping } from './shipping-quote.js';

const loja = { rates: { N: 3990, NE: 2990, CO: 2490, SE: 1590, S: 1990 }, freeShippingThresholdCents: 20000, handlingDays: 2 };

describe('frete de cada loja', () => {
  it('AC-149: valor da região, grátis a partir do limite, e indisponível sem tabela @spec:AC-149', () => {
    expect(quoteShipping(loja, 'SE', 19999)).toEqual({ status: 'ok', priceCents: 1590, free: false, handlingDays: 2 });
    expect(quoteShipping(loja, 'SE', 20000)).toEqual({ status: 'ok', priceCents: 0, free: true, handlingDays: 2 });
    expect(quoteShipping(loja, 'N', 100).status === 'ok' && quoteShipping(loja, 'N', 100)).toMatchObject({ priceCents: 3990 });
    expect(quoteShipping({ ...loja, freeShippingThresholdCents: null }, 'S', 999999)).toMatchObject({ priceCents: 1990, free: false });
    expect(quoteShipping(null, 'SE', 5000)).toEqual({ status: 'unavailable' });
  });
});
