import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './support/admin-test-kit.js';
import { cartApi, variantIds } from './support/cart-test-kit.js';
import { createCategory, createStore, insertListedProduct, type TestStore } from './support/product-test-kit.js';

describe('US-047 — O comprador vê o frete de cada loja', () => {
  let t: TestApp;
  let ana: TestStore;
  let bruno: TestStore;
  let vestidos: string;
  let cart: ReturnType<typeof cartApi>;
  const v: Record<string, string> = {};

  beforeAll(async () => {
    t = await startTestApp();
    cart = cartApi(t);
    vestidos = await createCategory(t.prisma, 'vestidos');
    ana = await createStore(t, 'Ana', vestidos);
    bruno = await createStore(t, 'Bruno', vestidos);
    await t.prisma.shippingSettings.create({
      data: { sellerId: ana.sellerId, originZip: '01310100', rates: { N: 3990, NE: 2990, CO: 2490, SE: 1590, S: 1990 }, freeShippingThresholdCents: 20000, handlingDays: 2 },
    });
  });

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    await t.prisma.cartItem.deleteMany();
    await t.prisma.cart.deleteMany();
    await t.prisma.productImage.deleteMany();
    await t.prisma.productVariant.deleteMany();
    await t.prisma.product.deleteMany();
    const daAna = await insertListedProduct(t.prisma, ana, { slug: 'vestido', categoryId: vestidos, variants: [{ size: 'M', priceCents: 10000, stock: 10 }] });
    const doBruno = await insertListedProduct(t.prisma, bruno, { slug: 'saia', categoryId: vestidos, variants: [{ size: 'M', priceCents: 5000, stock: 10 }] });
    Object.assign(v, { ana: (await variantIds(t.prisma, daAna))['M/Preto'], bruno: (await variantIds(t.prisma, doBruno))['M/Preto'] });
  });

  // Dado: uma loja que cobra R$ 15,90 no Sudeste, grátis acima de R$ 200,00, e outra sem frete
  // Quando: o dono lê o carrinho com um CEP de São Paulo, abaixo e acima do limite
  // Então: R$ 15,90 e depois grátis, sempre com o prazo de postagem; o total soma os fretes
  // E: a loja sem frete vem com o frete indisponível, sem entrar no total
  it('AC-149: frete por loja no carrinho @spec:AC-149 @spec:US-047', async () => {
    const primeiro = await cart.add({}, v.ana!, 1);
    const token = primeiro.body.cartToken as string;
    await cart.add({ token }, v.bruno!, 1);

    const abaixo = await cart.get({ token }, '?zipCode=01310-100');
    expect(abaixo.status, JSON.stringify(abaixo.body)).toBe(200);
    expect(abaixo.body.zipCode).toBe('01310100');
    expect(abaixo.body.groups.map((g: { shipping: unknown }) => g.shipping)).toEqual([
      { status: 'ok', priceCents: 1590, free: false, handlingDays: 2 },
      { status: 'unavailable' },
    ]);
    expect(abaixo.body).toMatchObject({ subtotalCents: 15000, shippingCents: 1590, totalCents: 16590 });

    await cart.change({ token }, primeiro.body.item.id, 2);
    const acima = await cart.get({ token }, '?zipCode=01310100');
    expect(acima.body.groups[0].shipping).toEqual({ status: 'ok', priceCents: 0, free: true, handlingDays: 2 });
    expect(acima.body).toMatchObject({ subtotalCents: 25000, shippingCents: 0, totalCents: 25000 });

    // Outra região: o valor da tabela daquela região.
    await cart.change({ token }, primeiro.body.item.id, 1);
    expect((await cart.get({ token }, '?zipCode=69005010')).body.groups[0].shipping).toMatchObject({ priceCents: 3990 });
    // Loja sem nada disponível não tem remessa.
    await t.prisma.productVariant.update({ where: { id: v.ana! }, data: { stock: 0 } });
    expect((await cart.get({ token }, '?zipCode=01310100')).body.groups[0].shipping).toBeNull();
  });

  // Dado: CEPs mal formados ou fora de qualquer faixa
  // Quando: o dono lê o carrinho com cada um
  // Então: 400 no campo zipCode; sem CEP, carrinho sem frete
  it('AC-150: CEP inválido @spec:AC-150', async () => {
    const { body } = await cart.add({}, v.ana!, 1);
    const token = body.cartToken as string;
    for (const zip of ['123', 'ABCDEFGH', '00000-000', '01310%00100']) {
      const res = await cart.get({ token }, `?zipCode=${zip}`);
      expect([res.status, res.body.errors?.[0]?.field], zip).toEqual([400, 'zipCode']);
    }
    const semCep = await cart.get({ token });
    expect(semCep.body).toMatchObject({ zipCode: null, shippingCents: 0, totalCents: 10000 });
    expect(semCep.body.groups[0].shipping).toBeNull();
  });
});
