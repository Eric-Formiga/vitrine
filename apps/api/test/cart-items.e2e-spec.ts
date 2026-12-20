import { createHash } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createPerson, startTestApp, type TestApp, type TestPerson } from './support/admin-test-kit.js';
import { cartApi, variantIds } from './support/cart-test-kit.js';
import { createCategory, createStore, insertListedProduct, type TestStore } from './support/product-test-kit.js';

describe('US-044 — O visitante monta um carrinho com produtos de várias lojas', () => {
  let t: TestApp;
  let ana: TestStore;
  let bruno: TestStore;
  let suspensa: TestStore;
  let dani: TestPerson;
  let vestidos: string;
  let cart: ReturnType<typeof cartApi>;
  const v: Record<string, string> = {};

  beforeAll(async () => {
    t = await startTestApp();
    cart = cartApi(t);
    vestidos = await createCategory(t.prisma, 'vestidos');
    ana = await createStore(t, 'Ana', vestidos);
    bruno = await createStore(t, 'Bruno', vestidos);
    suspensa = await createStore(t, 'Carla', vestidos, 'SUSPENDED');
    dani = await createPerson(t.prisma, 'Dani');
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
    const daAna = await insertListedProduct(t.prisma, ana, {
      slug: 'vestido', categoryId: vestidos,
      variants: [{ size: 'P', stock: 3 }, { size: 'M', stock: 30 }, { size: 'G', stock: 0 }, { size: 'GG', stock: 5, reserved: 5 }],
    });
    const doBruno = await insertListedProduct(t.prisma, bruno, { slug: 'saia', categoryId: vestidos, variants: [{ size: 'M', stock: 20 }] });
    const rascunho = await insertListedProduct(t.prisma, ana, { slug: 'rascunho', categoryId: vestidos, status: 'DRAFT' });
    const daSuspensa = await insertListedProduct(t.prisma, suspensa, { slug: 'da-suspensa', categoryId: vestidos });
    const a = await variantIds(t.prisma, daAna);
    Object.assign(v, {
      p3: a['P/Preto'], m30: a['M/Preto'], esgotada: a['G/Preto'], reservada: a['GG/Preto'],
      bruno: (await variantIds(t.prisma, doBruno))['M/Preto'],
      rascunho: (await variantIds(t.prisma, rascunho))['M/Preto'],
      suspensa: (await variantIds(t.prisma, daSuspensa))['M/Preto'],
    });
  });

  // Dado: um visitante sem carrinho e duas variantes à venda, de lojas diferentes
  // Quando: ele adiciona a primeira, a segunda e a primeira de novo
  // Então: o carrinho nasce na primeira, com o token uma única vez; as seguintes usam o token
  // E: dois itens, e a primeira variante soma as quantidades
  it('AC-139: adicionar cria o carrinho e soma a mesma variante @spec:AC-139 @spec:US-044', async () => {
    const primeira = await cart.add({}, v.m30!, 1);
    expect(primeira.status, JSON.stringify(primeira.body)).toBe(201);
    const token = primeira.body.cartToken as string;
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(primeira.body).toMatchObject({ item: { variantId: v.m30, quantity: 1 }, itemCount: 1 });

    const segunda = await cart.add({ token }, v.bruno!, 1);
    const terceira = await cart.add({ token }, v.m30!, 2);
    expect([segunda.status, terceira.status]).toEqual([201, 201]);
    expect(segunda.body.cartToken).toBeUndefined();
    expect(terceira.body).toMatchObject({ item: { variantId: v.m30, quantity: 3 }, itemCount: 2 });
    // Cinco "adicionar 1" ao mesmo tempo: nenhum se perde (o carrinho é travado na gravação).
    const juntos = await Promise.all(Array.from({ length: 5 }, () => cart.add({ token }, v.m30!, 1)));
    expect(juntos.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect((await t.prisma.cartItem.findFirstOrThrow({ where: { variantId: v.m30! } })).quantity).toBe(8);

    // O banco guarda só o hash do token, nunca o token.
    const carts = await t.prisma.cart.findMany();
    expect(carts).toHaveLength(1);
    expect(carts[0]?.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(JSON.stringify(carts)).not.toContain(token);
    // Token desconhecido ou fora do formato: outro carrinho, com outro token.
    const outro = await cart.add({ token: "x' OR 1=1" }, v.m30!, 1);
    expect(outro.body.cartToken).toMatch(/^[\w-]{43}$/);
    expect(outro.body.cartToken).not.toBe(token);
  });

  // Dado: variantes com 3 livres, esgotada, de rascunho e de loja suspensa
  // Quando: o visitante passa das regras
  // Então: OUT_OF_STOCK, 400, VARIANT_UNAVAILABLE e CART_FULL
  // E: nada muda no carrinho quando dá erro
  it('AC-140: regras de quantidade e de disponibilidade @spec:AC-140', async () => {
    // Visitante sem carrinho que recebe erro não ganha carrinho vazio.
    for (const [id, quantidade] of [[v.p3!, 4], [v.m30!, 11], [v.esgotada!, 1]] as const) {
      expect((await cart.add({}, id, quantidade)).status).toBeGreaterThanOrEqual(400);
    }
    expect(await t.prisma.cart.count()).toBe(0);

    const { body } = await cart.add({}, v.p3!, 1);
    const eu = { token: body.cartToken as string };

    const demais = await cart.add(eu, v.p3!, 3);
    expect([demais.status, demais.body.code, demais.body.available]).toEqual([422, 'OUT_OF_STOCK', 3]);
    for (const quantidade of [0, 11, 1.5]) {
      const invalida = await cart.add(eu, v.m30!, quantidade);
      expect([invalida.status, invalida.body.errors?.[0]?.field], String(quantidade)).toEqual([400, 'quantity']);
    }
    // 10 já no carrinho + 1 passa do máximo por item: 400, mesmo com estoque.
    expect((await cart.add(eu, v.m30!, 10)).status).toBe(201);
    expect((await cart.add(eu, v.m30!, 1)).status).toBe(400);
    for (const nome of ['esgotada', 'reservada', 'rascunho', 'suspensa']) {
      const fora = await cart.add(eu, v[nome]!, 1);
      expect([fora.status, fora.body.code], nome).toEqual([422, 'VARIANT_UNAVAILABLE']);
    }
    const itens = await t.prisma.cartItem.findMany({ orderBy: { addedAt: 'asc' } });
    expect(itens.map((i) => i.quantity)).toEqual([1, 10]);

    // 50 itens diferentes: o 51º é recusado.
    const muitas = await insertListedProduct(t.prisma, bruno, {
      slug: 'muitas-cores', categoryId: vestidos,
      variants: Array.from({ length: 49 }, (_, n) => ({ size: 'M', color: `Cor ${n}` })),
    });
    for (const id of Object.values(await variantIds(t.prisma, muitas)).slice(0, 48)) expect((await cart.add(eu, id, 1)).status).toBe(201);
    const cheio = await cart.add(eu, v.bruno!, 1);
    expect([cheio.status, cheio.body.code]).toEqual([422, 'CART_FULL']);
    // Mais da mesma variante continua valendo com o carrinho cheio.
    expect((await cart.add(eu, v.p3!, 1)).status).toBe(201);
    expect(await t.prisma.cartItem.count()).toBe(50);
  });

  // Dado: um vendedor logado e uma variante da loja dele
  // Quando: ele tenta adicioná-la
  // Então: 422 OWN_PRODUCT; de outra loja, pode
  it('AC-141: o vendedor não compra os próprios produtos @spec:AC-141', async () => {
    const propria = await cart.add({ auth: ana.auth }, v.m30!, 1);
    expect([propria.status, propria.body.code]).toEqual([422, 'OWN_PRODUCT']);
    const deOutra = await cart.add({ auth: ana.auth }, v.bruno!, 1);
    expect(deOutra.status).toBe(201);
    expect(deOutra.body.cartToken).toBeUndefined();
    expect((await t.prisma.cart.findFirstOrThrow({ where: { userId: ana.id } })).tokenHash).toBeNull();
  });

  // Dado: um carrinho com dois itens e o carrinho de outra pessoa
  // Quando: o dono muda a quantidade de um e tira o outro
  // Então: valem as mesmas regras; o item tirado some
  // E: mexer no item de outra pessoa responde 404
  it('AC-142: mudar a quantidade e tirar um item @spec:AC-142', async () => {
    const primeiro = await cart.add({}, v.m30!, 1);
    const eu = { token: primeiro.body.cartToken as string };
    const segundo = await cart.add(eu, v.p3!, 1);
    const daDani = await cart.add({ auth: dani.auth }, v.bruno!, 1);

    const mudou = await cart.change(eu, primeiro.body.item.id, 4);
    expect([mudou.status, mudou.body.quantity]).toEqual([200, 4]);
    expect((await cart.change(eu, segundo.body.item.id, 4)).body.code).toBe('OUT_OF_STOCK');
    expect((await cart.change(eu, segundo.body.item.id, 11)).status).toBe(400);
    expect((await cart.remove(eu, segundo.body.item.id)).status).toBe(204);
    expect(await t.prisma.cartItem.findMany({ where: { id: segundo.body.item.id } })).toHaveLength(0);

    const itemDaDani = daDani.body.item.id as string;
    for (const quem of [eu, {}, { token: 'a'.repeat(43) }]) {
      const alheio = await cart.change(quem, itemDaDani, 2);
      expect([alheio.status, alheio.body.code]).toEqual([404, 'CART_ITEM_NOT_FOUND']);
      expect((await cart.remove(quem, itemDaDani)).status).toBe(404);
    }
    expect((await t.prisma.cartItem.findUniqueOrThrow({ where: { id: itemDaDani } })).quantity).toBe(1);
    // Login opcional: sem token, segue como visitante; com token inválido, 401.
    expect((await cart.add({ auth: 'Bearer invalido' }, v.m30!, 1)).status).toBe(401);
  });
});
