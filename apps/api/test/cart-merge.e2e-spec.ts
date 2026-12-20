import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createPerson, startTestApp, type TestApp, type TestPerson } from './support/admin-test-kit.js';
import { cartApi, variantIds } from './support/cart-test-kit.js';
import { createCategory, createStore, insertListedProduct, type TestStore } from './support/product-test-kit.js';

describe('US-046 — O carrinho do visitante se junta ao da conta', () => {
  let t: TestApp;
  let ana: TestStore;
  let bruno: TestStore;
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
      slug: 'vestido', categoryId: vestidos, variants: [{ size: 'P', stock: 10 }, { size: 'M', stock: 10 }, { size: 'G', stock: 10 }],
    });
    const doBruno = await insertListedProduct(t.prisma, bruno, { slug: 'saia', categoryId: vestidos, variants: [{ size: 'M', stock: 10 }] });
    const a = await variantIds(t.prisma, daAna);
    Object.assign(v, { A: a['P/Preto'], B: a['M/Preto'], C: a['G/Preto'], doBruno: (await variantIds(t.prisma, doBruno))['M/Preto'] });
  });

  const quantidades = async (userId: string) =>
    Object.fromEntries(
      (await t.prisma.cartItem.findMany({ where: { cart: { userId } }, select: { variantId: true, quantity: true } })).map((i) => [i.variantId, i.quantity]),
    );

  // Dado: visitante com A (2) e B (1); conta com A (9) e C (1); A tem 10 livres
  // Quando: a pessoa entra e o site pede a junção
  // Então: A (10), B (1), C (1), e o carrinho do visitante some
  // E: sem carrinho na conta, o do visitante vira o da conta
  it('AC-146: juntar ao entrar @spec:AC-146 @spec:US-046', async () => {
    const primeiro = await cart.add({}, v.A!, 2);
    const token = primeiro.body.cartToken as string;
    await cart.add({ token }, v.B!, 1);
    await cart.add({ auth: dani.auth }, v.A!, 9);
    await cart.add({ auth: dani.auth }, v.C!, 1);

    const res = await cart.merge({ auth: dani.auth, token });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await quantidades(dani.id)).toEqual({ [v.A!]: 10, [v.B!]: 1, [v.C!]: 1 });
    expect(res.body.itemCount).toBe(3);
    expect(await t.prisma.cart.count()).toBe(1);

    // Sem carrinho na conta: o do visitante passa a ser dela. RN-16: a vendedora não leva a própria loja.
    const outro = await cart.add({}, v.doBruno!, 2);
    const tokenOutro = outro.body.cartToken as string;
    await cart.add({ token: tokenOutro }, v.A!, 1);
    const adotado = await cart.merge({ auth: ana.auth, token: tokenOutro });
    expect(adotado.status).toBe(200);
    expect(await quantidades(ana.id)).toEqual({ [v.doBruno!]: 2 });
    expect((await t.prisma.cart.findFirstOrThrow({ where: { userId: ana.id } })).tokenHash).toBeNull();
    // Com carrinho na conta: a soma para no disponível (3 livres, abaixo do máximo de 10), e a
    // vendedora continua sem levar a própria loja.
    await t.prisma.productVariant.update({ where: { id: v.doBruno! }, data: { stock: 3 } });
    const terceiro = await cart.add({}, v.doBruno!, 2);
    const tokenTerceiro = terceiro.body.cartToken as string;
    await cart.add({ token: tokenTerceiro }, v.B!, 1);
    await cart.merge({ auth: ana.auth, token: tokenTerceiro });
    expect(await quantidades(ana.id)).toEqual({ [v.doBruno!]: 3 });
  });

  // Dado: uma junção já feita
  // Quando: o site pede de novo, com token desconhecido ou sem token
  // Então: nada muda, e a resposta é o carrinho da conta
  // E: sem login, 401
  it('AC-147: juntar de novo não duplica nada @spec:AC-147', async () => {
    const primeiro = await cart.add({}, v.A!, 2);
    const token = primeiro.body.cartToken as string;
    await cart.merge({ auth: dani.auth, token });
    const antes = await quantidades(dani.id);

    for (const caller of [{ auth: dani.auth, token }, { auth: dani.auth, token: 'c'.repeat(43) }, { auth: dani.auth }, { auth: dani.auth, token: 'curto' }]) {
      const res = await cart.merge(caller);
      expect(res.status).toBe(200);
      expect(res.body.itemCount).toBe(1);
    }
    expect(await quantidades(dani.id)).toEqual(antes);
    expect((await cart.merge({ token })).status).toBe(401);
  });
});
