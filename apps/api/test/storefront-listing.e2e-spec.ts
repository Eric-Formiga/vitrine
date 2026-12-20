import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './support/admin-test-kit.js';
import { createCategory, createStore, insertListedProduct, type TestStore } from './support/product-test-kit.js';

type Listed = { slug: string; soldOut: boolean };

describe('US-032 — O visitante encontra produtos à venda', () => {
  let t: TestApp;
  let ana: TestStore;
  let suspensa: TestStore;
  let feminino: string;
  let vestidos: string;
  let camisas: string;

  const listar = (query = '') => request(t.app.getHttpServer()).get(`/v1/products${query}`);
  const produto = (slug: string, extra: Partial<Parameters<typeof insertListedProduct>[2]> = {}) =>
    insertListedProduct(t.prisma, ana, { slug, categoryId: vestidos, ...extra });
  const slugsDe = async (query = '') => {
    const res = await listar(query);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return (res.body.data as Listed[]).map((item) => item.slug);
  };
  /** Segue o nextCursor até o fim; `entre` roda depois da primeira página. */
  const todasAsPaginas = async (query: string, entre?: () => Promise<unknown>) => {
    const paginas: Listed[][] = [];
    let cursor: string | null = null;
    do {
      const res = await listar(`?${query}${cursor ? `&cursor=${cursor}` : ''}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      paginas.push(res.body.data);
      cursor = res.body.nextCursor;
      if (paginas.length === 1) await entre?.();
    } while (cursor && paginas.length < 50);
    return paginas;
  };

  beforeAll(async () => {
    t = await startTestApp();
    feminino = await createCategory(t.prisma, 'feminino');
    vestidos = await createCategory(t.prisma, 'vestidos', { parentId: feminino });
    const masculino = await createCategory(t.prisma, 'masculino');
    camisas = await createCategory(t.prisma, 'camisas', { parentId: masculino });
    ana = await createStore(t, 'Ana', vestidos);
    suspensa = await createStore(t, 'Carla', vestidos, 'SUSPENDED');
  });

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    await t.prisma.productImage.deleteMany();
    await t.prisma.productVariant.deleteMany();
    await t.prisma.product.deleteMany();
  });

  // Dado: produtos em todas as situações, um de loja suspensa e um esgotado
  // Quando: um visitante sem login lista os produtos
  // Então: vêm só os visíveis com alguma variante disponível
  // E: com capa, título, loja, menor preço e preço "de" da mais barata, sem dado interno
  it('AC-087: a listagem traz só o que está à venda @spec:AC-087 @spec:US-032', async () => {
    const id = await produto('a-venda', {
      variants: [
        { size: 'P', priceCents: 9000, compareAtCents: 12000 },
        { size: 'M', priceCents: 15000 },
      ],
    });
    await produto('rascunho', { status: 'DRAFT' });
    await produto('suspenso', { status: 'SUSPENDED' });
    await produto('arquivado', { status: 'ARCHIVED' });
    await insertListedProduct(t.prisma, suspensa, { slug: 'de-loja-suspensa', categoryId: vestidos });
    await produto('esgotado', { variants: [{ size: 'M', stock: 0 }] });
    await produto('todo-reservado', { variants: [{ size: 'M', stock: 3, reserved: 3 }] });
    await produto('so-a-arquivada-tem-estoque', { variants: [{ size: 'M', stock: 0 }, { size: 'G', archived: true }] });

    const res = await listar();

    expect(res.status).toBe(200);
    // Comparação exata: um campo a mais (estoque, SKU, dados da conta) derruba o teste.
    expect(res.body).toEqual({
      data: [
        {
          id,
          slug: 'a-venda',
          title: 'a-venda',
          condition: 'NEW',
          store: { slug: 'loja-ana', name: 'Loja Ana' },
          coverUrl: null,
          priceCents: 9000,
          compareAtCents: 12000,
          soldOut: false,
        },
      ],
      nextCursor: null,
      facets: null,
    });
  });

  // Dado: produtos em Vestidos (dentro de Feminino) e em Camisas (dentro de Masculino)
  // Quando: o visitante lista "feminino"
  // Então: vêm os dela e das subcategorias ativas; categoria inexistente ou arquivada: 404
  it('AC-088: a categoria inclui as subcategorias @spec:AC-088', async () => {
    const arquivada = await createCategory(t.prisma, 'saias', { parentId: feminino, archived: true });
    const midi = await createCategory(t.prisma, 'vestidos-midi', { parentId: vestidos });
    await produto('direto', { categoryId: feminino });
    await produto('vestido');
    await produto('neto', { categoryId: midi });
    await produto('na-arquivada', { categoryId: arquivada });
    await produto('camisa', { categoryId: camisas });

    expect((await slugsDe('?category=feminino')).toSorted()).toEqual(['direto', 'neto', 'vestido']);
    expect(await slugsDe('?category=camisas')).toEqual(['camisa']);
    for (const slug of ['nao-existe', 'saias']) {
      const res = await listar(`?category=${slug}`);
      expect([res.status, res.body.code]).toEqual([404, 'CATEGORY_NOT_FOUND']);
    }
  });

  // Dado: P a 80 em promoção, M a 150, G a 80 esgotado
  // Quando: tamanho, preço, condição e promoção são combinados
  // Então: só casa quando uma MESMA variante atende a tudo; vários tamanhos: qualquer um
  it('AC-089: filtros combinados valem para a mesma variante @spec:AC-089', async () => {
    await produto('vestido', {
      variants: [
        { size: 'P', priceCents: 8000, compareAtCents: 10000 },
        { size: 'M', priceCents: 15000 },
        { size: 'G', priceCents: 8000, stock: 0 },
      ],
    });
    await produto('usado', { condition: 'USED', variants: [{ size: 'GG', priceCents: 5000 }] });

    const casos: [string, string[]][] = [
      ['size=P&priceMax=10000', ['vestido']],
      ['size=M&priceMax=10000', []],
      ['size=G&priceMax=10000', []],
      ['size=M&priceMin=10000', ['vestido']],
      ['priceMin=8000&priceMax=8000', ['vestido']],
      ['size=P&promo=true', ['vestido']],
      ['size=M&promo=true', []],
      ['size=M,GG', ['usado', 'vestido']],
      ['condition=USED', ['usado']],
      ['condition=NEW&size=GG', []],
      ['seller=loja-ana', ['usado', 'vestido']],
    ];
    for (const [query, esperado] of casos) {
      expect((await slugsDe(`?${query}`)).toSorted(), query).toEqual(esperado);
    }
    // Loja que não está aprovada no filtro é entrada inválida (feature busca, AC-127).
    expect((await listar('?seller=loja-carla')).status).toBe(400);
  });

  // Dado: valores inválidos
  // Quando: a listagem é pedida com eles
  // Então: 400 VALIDATION_FAILED, com o campo
  it('AC-090: filtro inválido é recusado com o motivo @spec:AC-090', async () => {
    const cursorDe = (position: object) => Buffer.from(JSON.stringify(position)).toString('base64url');
    const id = '019a0000-0000-7000-8000-000000000000';
    const casos: [string, string][] = [
      ['priceMin=-1', 'priceMin'],
      ['priceMax=', 'priceMax'],
      ['priceMax=10.5', 'priceMax'],
      ['priceMax=99999999999', 'priceMax'],
      ['priceMin=200&priceMax=100', 'priceMin'],
      ['condition=VELHO', 'condition'],
      ['sort=mais-vendidos', 'sort'],
      ['size=XXXXG', 'size'],
      ['limit=25', 'limit'],
      ['cursor=abc', 'cursor'],
      // Bem formado, mas com a chave de outro tipo, e de outra ordenação.
      [`cursor=${cursorDe({ sort: 'newest', soldOut: false, key: "1' OR 1=1", id })}`, 'cursor'],
      [`sort=newest&cursor=${cursorDe({ sort: 'price_asc', soldOut: false, key: 100, id })}`, 'cursor'],
    ];
    for (const [query, campo] of casos) {
      const res = await listar(`?${query}`);
      expect([res.status, res.body.code], query).toEqual([400, 'VALIDATION_FAILED']);
      expect(res.body.errors, query).toEqual([{ field: campo, message: expect.any(String) }]);
    }
  });

  // Dado: datas e preços diferentes, e dois com o mesmo preço
  // Quando: o visitante ordena
  // Então: segue a ordem pedida, e os empatados saem sempre iguais
  it('AC-091: ordenação por mais novos, menor e maior preço @spec:AC-091', async () => {
    const dia = (n: number) => new Date(Date.UTC(2026, 10, n));
    await produto('antigo-caro', { publishedAt: dia(1), variants: [{ size: 'M', priceCents: 30000 }] });
    await produto('novo-barato', { publishedAt: dia(3), variants: [{ size: 'P', priceCents: 40000 }, { size: 'M', priceCents: 10000 }] });
    await produto('empate-1', { publishedAt: dia(2), variants: [{ size: 'M', priceCents: 20000 }] });
    await produto('empate-2', { publishedAt: dia(2), variants: [{ size: 'M', priceCents: 20000 }] });

    const novos = await slugsDe();
    const barato = await slugsDe('?sort=price_asc');
    const caro = await slugsDe('?sort=price_desc');

    expect(novos).toEqual(await slugsDe('?sort=newest'));
    expect([novos[0], novos[3]]).toEqual(['novo-barato', 'antigo-caro']);
    expect([barato[0], barato[3]]).toEqual(['novo-barato', 'antigo-caro']);
    expect([caro[0], caro[3]]).toEqual(['antigo-caro', 'novo-barato']);
    // O id desempata: nas três ordens, os empatados têm lugar fixo.
    expect(barato.slice(1, 3)).toEqual(['empate-1', 'empate-2']);
    expect(caro.slice(1, 3)).toEqual(['empate-2', 'empate-1']);
    expect(novos.slice(1, 3)).toEqual(['empate-2', 'empate-1']);
  });

  // Dado: 30 produtos visíveis
  // Quando: um produto novo é publicado entre a primeira página e a próxima
  // Então: a segunda traz os 6 restantes, sem repetir nem pular, e o nextCursor é nulo
  it('AC-092: "carregar mais" não repete nem pula produtos @spec:AC-092', async () => {
    // De dois em dois, com a mesma data e o mesmo preço: o corte cai no meio dos empates.
    for (let n = 0; n < 30; n++) {
      const par = Math.floor(n / 2);
      await produto(`p-${n}`, {
        publishedAt: new Date(Date.UTC(2026, 10, 1 + par)),
        variants: [{ size: 'M', priceCents: 10000 + par * 100 }],
      });
    }
    const originais = Array.from({ length: 30 }, (_, n) => `p-${n}`).toSorted();

    const paginas = await todasAsPaginas('sort=newest', () => produto('recem-publicado'));
    expect(paginas.map((pagina) => pagina.length)).toEqual([24, 6]);
    expect(paginas.flat().map((item) => item.slug).toSorted()).toEqual(originais);

    await t.prisma.product.updateMany({ where: { slug: 'recem-publicado' }, data: { status: 'ARCHIVED' } });
    for (const sort of ['newest', 'price_asc', 'price_desc']) {
      const vistos = (await todasAsPaginas(`sort=${sort}&limit=7`)).flat().map((item) => item.slug);
      expect(vistos.toSorted(), sort).toEqual(originais);
    }
  });

  // Dado: disponíveis e esgotados
  // Quando: o visitante liga "incluir esgotados"
  // Então: eles vêm marcados e depois de todos os disponíveis, em qualquer ordem e página
  it('AC-093: os esgotados entram marcados e no fim @spec:AC-093', async () => {
    const semEstoque = [{ size: 'M', priceCents: 100, stock: 0 }];
    const reservado = [{ size: 'M', priceCents: 90000, stock: 2, reserved: 2 }];
    for (let n = 0; n < 4; n++) {
      await produto(`disponivel-${n}`, { publishedAt: new Date(Date.UTC(2026, 10, 1 + n)), variants: [{ size: 'M', priceCents: 1000 + n }] });
      await produto(`esgotado-${n}`, { variants: n % 2 ? semEstoque : reservado });
    }

    for (const sort of ['newest', 'price_asc', 'price_desc']) {
      const vistos = (await todasAsPaginas(`includeSoldOut=true&sort=${sort}&limit=3`)).flat();
      expect(vistos.map((item) => item.soldOut), sort).toEqual([false, false, false, false, true, true, true, true]);
      expect(new Set(vistos.map((item) => item.slug)).size, sort).toBe(8);
      expect(vistos.every((item) => item.slug.startsWith('esgotado') === item.soldOut), sort).toBe(true);
    }
    expect(await slugsDe()).toHaveLength(4);
  });
});
