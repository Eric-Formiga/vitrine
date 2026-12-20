import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { CleanGuestCartsUseCase } from '../src/modules/cart/application/clean-guest-carts.use-case.js';
import { createPerson, startTestApp, type TestApp } from './support/admin-test-kit.js';
import { cartApi, variantIds } from './support/cart-test-kit.js';
import { createCategory, createStore, insertListedProduct, type TestStore } from './support/product-test-kit.js';

const DIA = 24 * 60 * 60 * 1000;

describe('US-045 — O carrinho mostra preço e estoque de agora', () => {
  let t: TestApp;
  let ana: TestStore;
  let bruno: TestStore;
  let vestidos: string;
  let cart: ReturnType<typeof cartApi>;
  let vestido: string;
  const v: Record<string, string> = {};

  beforeAll(async () => {
    t = await startTestApp();
    cart = cartApi(t);
    vestidos = await createCategory(t.prisma, 'vestidos');
    ana = await createStore(t, 'Ana', vestidos);
    bruno = await createStore(t, 'Bruno', vestidos);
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
    vestido = await insertListedProduct(t.prisma, ana, {
      slug: 'vestido', categoryId: vestidos,
      variants: [{ size: 'P', priceCents: 10000, stock: 10 }, { size: 'M', priceCents: 12000, compareAtCents: 15000, stock: 10 }],
    });
    const saia = await insertListedProduct(t.prisma, bruno, { slug: 'saia', categoryId: vestidos, variants: [{ size: 'M', priceCents: 5000, stock: 10 }] });
    const a = await variantIds(t.prisma, vestido);
    Object.assign(v, { p: a['P/Preto'], m: a['M/Preto'], saia: (await variantIds(t.prisma, saia))['M/Preto'] });
  });

  /** Um visitante com itens; devolve o token. */
  const visitante = async (itens: [string, number][]) => {
    const primeiro = await cart.add({}, itens[0]![0], itens[0]![1]);
    const token = primeiro.body.cartToken as string;
    for (const [id, quantidade] of itens.slice(1)) expect((await cart.add({ token }, id, quantidade)).status).toBe(201);
    return token;
  };

  // Dado: um carrinho com itens de duas lojas
  // Quando: o dono o lê
  // Então: agrupado por loja, com os dados de cada item, subtotais e total
  // E: vazio, ou token desconhecido, responde vazio sem erro
  it('AC-143: carrinho agrupado por loja, com totais @spec:AC-143 @spec:US-045', async () => {
    const token = await visitante([[v.p!, 2], [v.saia!, 1], [v.m!, 1]]);

    const res = await cart.get({ token });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.groups.map((g: { store: { slug: string } }) => g.store.slug)).toEqual(['loja-ana', 'loja-bruno']);
    expect(res.body.groups[0].items[1]).toEqual({
      id: expect.any(String), variantId: v.m, productSlug: 'vestido', title: 'vestido', coverUrl: null, size: 'M', color: 'Preto',
      unitPriceCents: 12000, compareAtCents: 15000, quantity: 1, totalCents: 12000, available: true, adjusted: false, priceChanged: null,
    });
    expect(res.body).toMatchObject({ itemCount: 3, subtotalCents: 37000, shippingCents: 0, discountCents: 0, totalCents: 37000, zipCode: null });
    expect(res.body.groups.map((g: { subtotalCents: number }) => g.subtotalCents)).toEqual([32000, 5000]);

    const vazio = { itemCount: 0, groups: [], subtotalCents: 0, totalCents: 0 };
    expect((await cart.get({})).body).toMatchObject(vazio);
    expect((await cart.get({ token: 'b'.repeat(43) })).body).toMatchObject(vazio);
    expect(await t.prisma.cart.count()).toBe(1);
  });

  // Dado: preço que subiu, produto arquivado e quantidade acima do disponível
  // Quando: o dono lê o carrinho
  // Então: priceChanged, indisponível fora dos totais, ajustado para o disponível
  // E: o aviso de preço aparece uma vez
  it('AC-144: preço que mudou, item que saiu e quantidade ajustada @spec:AC-144', async () => {
    const token = await visitante([[v.p!, 1], [v.saia!, 1], [v.m!, 5]]);
    await t.prisma.productVariant.update({ where: { id: v.p! }, data: { priceCents: 11000 } });
    await t.prisma.product.updateMany({ where: { slug: 'saia' }, data: { status: 'ARCHIVED' } });
    await t.prisma.productVariant.update({ where: { id: v.m! }, data: { stock: 2 } });

    const res = await cart.get({ token });
    const itens = res.body.groups.flatMap((g: { items: unknown[] }) => g.items) as Record<string, unknown>[];
    const de = (id: string) => itens.find((i) => i.variantId === id)!;

    expect(de(v.p!).priceChanged).toEqual({ fromCents: 10000, toCents: 11000 });
    expect([de(v.saia!).available, de(v.saia!).totalCents]).toEqual([false, 0]);
    expect([de(v.m!).quantity, de(v.m!).adjusted]).toEqual([2, true]);
    expect(res.body.totalCents).toBe(11000 + 2 * 12000);

    const depois = await cart.get({ token });
    const itensDepois = depois.body.groups.flatMap((g: { items: unknown[] }) => g.items) as Record<string, unknown>[];
    expect(itensDepois.find((i) => i.variantId === v.p)?.priceChanged).toBeNull();
    expect(itensDepois.find((i) => i.variantId === v.m)).toMatchObject({ quantity: 2, adjusted: false });
    expect((await t.prisma.cartItem.findFirstOrThrow({ where: { variantId: v.m! } })).quantity).toBe(2);
  });

  // Dado: um carrinho de visitante de 31 dias, um de ontem e um de conta antigo
  // Quando: a limpeza roda
  // Então: só o primeiro some, com os itens
  it('AC-145: carrinho de visitante esquecido é apagado @spec:AC-145', async () => {
    const velho = await visitante([[v.p!, 1]]);
    const recente = await visitante([[v.saia!, 1]]);
    const dani = await createPerson(t.prisma, 'Dani');
    expect((await cart.add({ auth: dani.auth }, v.m!, 1)).status).toBe(201);
    const agora = new Date();
    const [cVelho, cRecente] = await Promise.all([velho, recente].map((token) => t.prisma.cart.findFirstOrThrow({ where: { tokenHash: { not: null } }, skip: token === velho ? 0 : 1, orderBy: { createdAt: 'asc' } })));
    await t.prisma.cart.update({ where: { id: cVelho!.id }, data: { lastUsedAt: new Date(agora.getTime() - 31 * DIA) } });
    await t.prisma.cart.update({ where: { id: cRecente!.id }, data: { lastUsedAt: new Date(agora.getTime() - DIA) } });
    await t.prisma.cart.updateMany({ where: { userId: dani.id }, data: { lastUsedAt: new Date(agora.getTime() - 90 * DIA) } });

    const apagados = await t.app.get(CleanGuestCartsUseCase).execute(agora);

    expect(apagados).toBe(1);
    expect(await t.prisma.cart.findUnique({ where: { id: cVelho!.id } })).toBeNull();
    expect(await t.prisma.cartItem.count({ where: { cartId: cVelho!.id } })).toBe(0);
    expect(await t.prisma.cart.count()).toBe(2);
    expect((await cart.get({ token: velho })).body.itemCount).toBe(0);
  });
});
