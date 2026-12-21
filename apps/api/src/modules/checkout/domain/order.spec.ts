import { describe, expect, it } from 'vitest';

import { OwnProductError } from '../../cart/domain/cart-errors.js';
import { type CartLine, reviewCart } from '../../cart/domain/cart-review.js';
import type { ShippingQuote } from '../../cart/domain/shipping-quote.js';
import {
  CartEmptyError,
  InsufficientStockError,
  ItemUnavailableError,
  PriceChangedError,
  ShippingUnavailableError,
} from './checkout-errors.js';
import {
  assertCheckoutable,
  assertShippingAvailable,
  buildOrderDraft,
  commissionCents,
  explainFailedReservation,
  formatOrderNumber,
  RESERVATION_MINUTES,
} from './order.js';

const ANA = { id: 'loja-ana', slug: 'ana', name: 'Loja Ana' };
const BRUNO = { id: 'loja-bruno', slug: 'bruno', name: 'Loja Bruno' };

let sequence = 0;
function line(overrides: Partial<CartLine> = {}): CartLine {
  sequence += 1;
  return {
    itemId: `item-${sequence}`,
    variantId: `variante-${sequence}`,
    productSlug: 'vestido',
    title: 'Vestido',
    coverPath: 'sellers/ana/foto.webp',
    size: 'M',
    color: 'Preto',
    store: ANA,
    priceCents: 10_000,
    compareAtCents: null,
    priceSeenCents: 10_000,
    quantity: 1,
    free: 5,
    sellable: true,
    addedAt: new Date(2026, 11, 20, 10, 0, sequence),
    ...overrides,
  };
}

const ok = (priceCents: number): ShippingQuote => ({ status: 'ok', priceCents, free: priceCents === 0, handlingDays: 2 });

describe('número do pedido', () => {
  it('AC-159: VT- e seis dígitos, mais quando passa de um milhão @spec:AC-159', () => {
    expect(formatOrderNumber(1)).toBe('VT-000001');
    expect(formatOrderNumber(123n)).toBe('VT-000123');
    expect(formatOrderNumber(999_999)).toBe('VT-999999');
    expect(formatOrderNumber(1_000_000)).toBe('VT-1000000');
  });
});

describe('comissão', () => {
  it('AC-159: sobre o subtotal, em centavos inteiros, com meio centavo subindo @spec:AC-159', () => {
    expect(commissionCents(20_000, 1200)).toBe(2400);
    expect(commissionCents(5_000, 1500)).toBe(750);
    // 12% de R$ 0,05 = 0,6 centavo -> 1; 10% de R$ 0,05 = 0,5 centavo -> 1; 10% de R$ 0,04 = 0,4 -> 0
    expect(commissionCents(5, 1200)).toBe(1);
    expect(commissionCents(5, 1000)).toBe(1);
    expect(commissionCents(4, 1000)).toBe(0);
    expect(commissionCents(9_999, 1200)).toBe(1200);
  });

  it('AC-159: sem comissão e com comissão total @spec:AC-159', () => {
    expect(commissionCents(12_345, 0)).toBe(0);
    expect(commissionCents(12_345, 10_000)).toBe(12_345);
  });
});

describe('conferências antes de cobrar', () => {
  it('AC-160: tudo certo não lança @spec:AC-160', () => {
    expect(() => assertCheckoutable([line(), line({ store: BRUNO })], null)).not.toThrow();
  });

  it('AC-160: carrinho vazio @spec:AC-160', () => {
    expect(() => assertCheckoutable([], null)).toThrow(CartEmptyError);
  });

  it('AC-165: item da própria loja (RN-16) @spec:AC-165', () => {
    expect(() => assertCheckoutable([line(), line({ store: BRUNO })], BRUNO.id)).toThrow(OwnProductError);
    expect(() => assertCheckoutable([line()], BRUNO.id)).not.toThrow();
  });

  it('AC-160: preço diferente do último visto, com o preço antigo e o novo (ASM-050) @spec:AC-160', () => {
    const changed = line({ priceCents: 12_000, priceSeenCents: 10_000, title: 'Saia' });
    expect.assertions(2);
    try {
      assertCheckoutable([line(), changed], null);
    } catch (error) {
      expect(error).toBeInstanceOf(PriceChangedError);
      expect((error as PriceChangedError).extensions).toEqual({
        items: [{ variantId: changed.variantId, title: 'Saia', fromCents: 10_000, toCents: 12_000 }],
      });
    }
  });

  it('AC-160: mais unidades do que as livres, com o disponível; esgotado é disponível 0 @spec:AC-160', () => {
    const short = line({ quantity: 3, free: 2, title: 'Saia' });
    const soldOut = line({ quantity: 1, free: 0 });
    expect.assertions(2);
    try {
      assertCheckoutable([short, soldOut], null);
    } catch (error) {
      expect(error).toBeInstanceOf(InsufficientStockError);
      expect((error as InsufficientStockError).extensions).toEqual({
        items: [
          { variantId: short.variantId, title: 'Saia', requested: 3, available: 2 },
          { variantId: soldOut.variantId, title: 'Vestido', requested: 1, available: 0 },
        ],
      });
    }
  });

  it('AC-160: item fora de venda, sem olhar o estoque nem o preço dele @spec:AC-160', () => {
    const gone = line({ sellable: false, free: 0, priceCents: 9_000, priceSeenCents: 10_000 });
    expect(() => assertCheckoutable([line(), gone], null)).toThrow(ItemUnavailableError);
  });

  it('AC-160: a ordem das recusas é vazio, própria loja, preço, estoque, fora de venda @spec:AC-160', () => {
    const price = line({ priceCents: 2, priceSeenCents: 1 });
    const stock = line({ quantity: 2, free: 1 });
    const gone = line({ sellable: false });
    expect(() => assertCheckoutable([gone, stock, price], null)).toThrow(PriceChangedError);
    expect(() => assertCheckoutable([gone, stock], null)).toThrow(InsufficientStockError);
    expect(() => assertCheckoutable([gone, line()], null)).toThrow(ItemUnavailableError);
    expect(() => assertCheckoutable([gone, price], ANA.id)).toThrow(OwnProductError);
  });

  it('AC-160: loja sem frete recusa e nomeia as lojas @spec:AC-160', () => {
    const review = reviewCart([line(), line({ store: BRUNO })]);
    const quotes = new Map<string, ShippingQuote>([[ANA.id, ok(1500)]]);
    expect.assertions(3);
    try {
      assertShippingAvailable(review, quotes);
    } catch (error) {
      expect(error).toBeInstanceOf(ShippingUnavailableError);
      expect((error as ShippingUnavailableError).extensions).toEqual({ stores: [BRUNO] });
    }
    quotes.set(BRUNO.id, { status: 'unavailable' });
    expect(() => assertShippingAvailable(review, quotes)).toThrow(ShippingUnavailableError);
  });
});

describe('o pedido a gravar', () => {
  const address = {
    recipientName: 'Dani Souza', zipCode: '01310100', street: 'Avenida Paulista', number: '1000',
    complement: null, district: 'Bela Vista', city: 'São Paulo', state: 'SP',
  } as const;
  const now = new Date('2026-12-20T12:00:00.000Z');

  function draftOf(commissions: Map<string, number | null> = new Map()) {
    const review = reviewCart([
      line({ store: ANA, priceCents: 10_000, priceSeenCents: 10_000, quantity: 2 }),
      line({ store: BRUNO, priceCents: 5_000, priceSeenCents: 5_000, size: 'G', color: 'Azul', coverPath: null }),
    ]);
    const quotes = new Map<string, ShippingQuote>([[ANA.id, ok(1590)], [BRUNO.id, ok(0)]]);
    return buildOrderDraft({ userId: 'pessoa', address, review, quotes, commissions, imageUrlOf: (path) => `https://storage.test/${path}`, now });
  }

  it('AC-159: um sub-pedido por loja, com itens, frete e comissão congelados @spec:AC-159', () => {
    const draft = draftOf(new Map([[BRUNO.id, 1500]]));
    expect(draft.sellerOrders.map((so) => [so.sellerId, so.itemsSubtotalCents, so.shippingCents, so.commissionBps, so.commissionCents])).toEqual([
      [ANA.id, 20_000, 1590, 1200, 2400],
      [BRUNO.id, 5_000, 0, 1500, 750],
    ]);
    expect(draft.sellerOrders[0]!.items).toEqual([
      {
        variantId: expect.any(String), productTitle: 'Vestido', variantLabel: 'M / Preto',
        imageUrl: 'https://storage.test/sellers/ana/foto.webp', unitPriceCents: 10_000, quantity: 2, totalCents: 20_000,
      },
    ]);
    expect(draft.sellerOrders[1]!.items[0]).toMatchObject({ variantLabel: 'G / Azul', imageUrl: null });
    expect(draft).toMatchObject({ itemsTotalCents: 25_000, shippingTotalCents: 1590, grandTotalCents: 26_590, userId: 'pessoa', address });
  });

  it('AC-159: o frete não paga comissão e entra no repasse (ASM-052) @spec:AC-159', () => {
    const [ana, bruno] = draftOf().sellerOrders;
    expect(ana!.commissionCents).toBe(2400);
    expect(ana!.payoutAmountCents).toBe(20_000 - 2400 + 1590);
    expect(bruno!.payoutAmountCents).toBe(5_000 - 600);
  });

  it('AC-159: a reserva vence em 15 minutos @spec:AC-159', () => {
    expect(RESERVATION_MINUTES).toBe(15);
    expect(draftOf().expiresAt).toEqual(new Date('2026-12-20T12:15:00.000Z'));
  });
});

describe('reserva que não coube', () => {
  const item = { variantId: 'v1', productTitle: 'Saia', variantLabel: 'M / Preto', imageUrl: null, unitPriceCents: 5000, quantity: 2, totalCents: 10_000 };

  it('AC-160: fora de venda (ou sumiu) vem antes do preço e do estoque @spec:AC-160', () => {
    expect(explainFailedReservation(item, null)).toBeInstanceOf(ItemUnavailableError);
    expect(explainFailedReservation(item, { priceCents: 9000, free: 0, sellable: false })).toBeInstanceOf(ItemUnavailableError);
  });

  it('AC-160: preço diferente do congelado, com o de antes e o de agora @spec:AC-160', () => {
    const error = explainFailedReservation(item, { priceCents: 5500, free: 0, sellable: true });
    expect(error).toBeInstanceOf(PriceChangedError);
    expect(error.extensions).toEqual({ items: [{ variantId: 'v1', title: 'Saia', fromCents: 5000, toCents: 5500 }] });
  });

  it('AC-161: com preço igual, é falta de estoque, com o que sobrou (nunca negativo) @spec:AC-161', () => {
    const error = explainFailedReservation(item, { priceCents: 5000, free: 1, sellable: true });
    expect(error).toBeInstanceOf(InsufficientStockError);
    expect(error.extensions).toEqual({ items: [{ variantId: 'v1', title: 'Saia', requested: 2, available: 1 }] });
    expect(explainFailedReservation(item, { priceCents: 5000, free: -3, sellable: true }).extensions).toEqual({
      items: [{ variantId: 'v1', title: 'Saia', requested: 2, available: 0 }],
    });
  });
});
