import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './support/admin-test-kit.js';
import { createCategory, createStore, insertListedProduct, type TestStore } from './support/product-test-kit.js';

describe('US-035 e US-036 — As lojas para o visitante (API)', () => {
  let t: TestApp;
  let ana: TestStore;
  let carla: TestStore;
  let vestidos: string;
  const http = () => request(t.app.getHttpServer());

  beforeAll(async () => {
    t = await startTestApp();
    vestidos = await createCategory(t.prisma, 'vestidos');
    ana = await createStore(t, 'Ana', vestidos);
    await t.prisma.seller.update({ where: { id: ana.sellerId }, data: { instagram: 'lojadaana' } });
    await createStore(t, 'Bruno', vestidos);
    carla = await createStore(t, 'Carla', vestidos, 'SUSPENDED');
    await createStore(t, 'Dani', vestidos, 'PENDING');
    const edu = await createStore(t, 'Edu', vestidos, 'PENDING');
    await t.prisma.seller.update({ where: { id: edu.sellerId }, data: { status: 'REJECTED' } });
  });

  afterAll(async () => {
    await t?.close();
  });

  // Dado: uma loja aprovada, uma em análise, uma rejeitada e uma suspensa
  // Quando: o visitante pede cada uma
  // Então: a aprovada traz só os dados públicos; as outras respondem 404
  // E: nada de documento, chave Pix, titular, comissão, e-mail ou conta dona
  it('AC-107: perfil público da loja, sem nenhum dado interno @spec:AC-107 @spec:US-035', async () => {
    const res = await http().get('/v1/stores/loja-ana');

    expect(res.status).toBe(200);
    // Comparação exata: qualquer campo a mais derruba o teste.
    expect(res.body).toEqual({
      slug: 'loja-ana',
      name: 'Loja Ana',
      bio: 'Loja de teste da Vitrine.',
      instagram: 'lojadaana',
      joinedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
    });
    for (const slug of ['loja-dani', 'loja-edu', 'loja-carla', 'nao-existe']) {
      const negada = await http().get(`/v1/stores/${slug}`);
      expect([negada.status, negada.body.code], slug).toEqual([404, 'SELLER_NOT_FOUND']);
    }
  });

  // Dado: uma loja aprovada com produtos à venda, uma aprovada sem nenhum e uma suspensa
  // Quando: o visitante lista as lojas
  // Então: vem só a primeira, com a quantidade de produtos à venda
  it('AC-110: só as lojas com produtos à venda @spec:AC-110', async () => {
    await insertListedProduct(t.prisma, ana, { slug: 'um', categoryId: vestidos, variants: [{ size: 'P' }, { size: 'M' }] });
    await insertListedProduct(t.prisma, ana, { slug: 'dois', categoryId: vestidos });
    await insertListedProduct(t.prisma, ana, { slug: 'esgotado', categoryId: vestidos, variants: [{ size: 'M', stock: 0 }] });
    await insertListedProduct(t.prisma, ana, { slug: 'rascunho', categoryId: vestidos, status: 'DRAFT' });
    await insertListedProduct(t.prisma, carla, { slug: 'da-suspensa', categoryId: vestidos });

    const res = await http().get('/v1/stores');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ slug: 'loja-ana', name: 'Loja Ana', bio: 'Loja de teste da Vitrine.', productCount: 2 }]);
  });
});
