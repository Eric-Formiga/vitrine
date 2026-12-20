import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './support/admin-test-kit.js';
import { createCategory, createStore, insertListedProduct, type TestStore } from './support/product-test-kit.js';

const COR = { preto: '#1A1A1A', azul: '#1E3A8A', vermelho: '#7F1D1D' };

describe('US-040 — Cor, loja e contagens', () => {
  let t: TestApp;
  let ana: TestStore;
  let bruno: TestStore;
  let vestidos: string;

  const listar = (query: string) => request(t.app.getHttpServer()).get(`/v1/products?${query}`);
  const slugs = async (query: string) => {
    const res = await listar(query);
    expect(res.status, `${query}: ${JSON.stringify(res.body)}`).toBe(200);
    return (res.body.data as { slug: string }[]).map((item) => item.slug).toSorted();
  };
  const contagem = (lista: { value: string; count: number }[]) => Object.fromEntries(lista.map((o) => [o.value, o.count]));

  beforeAll(async () => {
    t = await startTestApp();
    vestidos = await createCategory(t.prisma, 'vestidos');
    ana = await createStore(t, 'Ana', vestidos);
    bruno = await createStore(t, 'Bruno', vestidos);
    await createStore(t, 'Carla', vestidos, 'SUSPENDED');
  });

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    await t.prisma.productImage.deleteMany();
    await t.prisma.productVariant.deleteMany();
    await t.prisma.product.deleteMany();
    // A: M preto e G azul; B (usado): M azul; C (Bruno): P preto; D (Bruno): M vermelho esgotado.
    await insertListedProduct(t.prisma, ana, {
      slug: 'a', categoryId: vestidos,
      variants: [{ size: 'M', color: 'Ônix', colorHex: COR.preto }, { size: 'G', color: 'Marinho', colorHex: COR.azul }],
    });
    await insertListedProduct(t.prisma, ana, { slug: 'b', categoryId: vestidos, condition: 'USED', variants: [{ size: 'M', color: 'Marinho', colorHex: COR.azul }] });
    await insertListedProduct(t.prisma, bruno, { slug: 'c', categoryId: vestidos, variants: [{ size: 'P', color: 'Preto', colorHex: COR.preto }] });
    await insertListedProduct(t.prisma, bruno, { slug: 'd', categoryId: vestidos, variants: [{ size: 'M', color: 'Vinho', colorHex: COR.vermelho, stock: 0 }] });
  });

  // Dado: as cores do exemplo da spec
  // Quando: cada uma é classificada na paleta
  // Então: preto, cinza, branco, azul, vermelho e bege
  it('AC-126: a paleta base classifica cada cor pelo código @spec:AC-126 @spec:US-040', async () => {
    const casos: [string, string][] = [
      ['#1A1A1A', 'preto'], ['#3B3B3B', 'cinza'], ['#F5F5F0', 'branco'], ['#1E3A8A', 'azul'], ['#7F1D1D', 'vermelho'], ['#D2B48C', 'bege'],
      ['#8B4513', 'marrom'], ['#FFA500', 'laranja'], ['#FFD700', 'amarelo'], ['#228B22', 'verde'], ['#800080', 'roxo'], ['#FFC0CB', 'rosa'],
    ];
    for (const [hex, familia] of casos) {
      const [linha] = await t.prisma.$queryRaw<{ f: string }[]>`SELECT color_family(${hex}) AS f`;
      expect(linha?.f, hex).toBe(familia);
    }
    // A coluna da variante acompanha o código da cor.
    const variante = await t.prisma.productVariant.findFirstOrThrow({ where: { color: 'Ônix' } });
    expect(variante.colorFamily).toBe('preto');
  });

  // Dado: produtos de duas lojas, em várias cores
  // Quando: o visitante filtra por cores e lojas
  // Então: qualquer uma delas, na mesma variante que os outros filtros
  // E: cor ou loja desconhecida responde 400
  it('AC-127: filtrar por cor e por loja @spec:AC-127', async () => {
    expect(await slugs('color=preto')).toEqual(['a', 'c']);
    expect(await slugs('color=preto,azul')).toEqual(['a', 'b', 'c']);
    expect(await slugs('color=vermelho')).toEqual([]);
    expect(await slugs('color=vermelho&includeSoldOut=true')).toEqual(['d']);
    expect(await slugs('seller=loja-bruno')).toEqual(['c']);
    expect(await slugs('seller=loja-ana,loja-bruno&color=preto')).toEqual(['a', 'c']);
    // Mesma variante: o A tem M e tem azul, mas não M azul.
    expect(await slugs('size=M&color=azul')).toEqual(['b']);
    expect(await slugs('size=G&color=azul')).toEqual(['a']);

    for (const [query, campo] of [['color=fucsia', 'color'], ['seller=nao-existe', 'seller'], ['seller=loja-carla', 'seller']]) {
      const res = await listar(query!);
      expect([res.status, res.body.errors?.[0]?.field], query).toEqual([400, campo]);
    }
  });

  // Dado: tamanhos, cores, lojas e condições variados
  // Quando: a listagem é pedida com contagens e com o M marcado
  // Então: cada opção traz a quantidade ao marcá-la, considerando os outros filtros
  // E: o tamanho ignora o próprio filtro; opções marcadas aparecem mesmo com zero
  it('AC-128: contagens que consideram os outros filtros @spec:AC-128', async () => {
    const res = await listar('category=vestidos&size=M&facets=true');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { size, color, seller, condition } = res.body.facets;

    expect(size.map((o: { value: string }) => o.value)).toEqual(['P', 'M', 'G']);
    expect(contagem(size)).toEqual({ P: 1, M: 2, G: 1 });
    expect(contagem(color)).toEqual({ preto: 1, azul: 1 });
    expect(color[0]).toEqual({ value: 'preto', label: 'Preto', count: 1, hex: expect.stringMatching(/^#/) });
    expect(seller).toEqual([{ value: 'loja-ana', label: 'Loja Ana', count: 2 }]);
    expect(condition).toEqual([
      { value: 'NEW', label: 'Novo', count: 1 },
      { value: 'USED', label: 'Usado', count: 1 },
    ]);

    const marcadas = await listar('size=XGG&color=roxo&seller=loja-bruno&facets=true');
    expect(contagem(marcadas.body.facets.size)).toMatchObject({ XGG: 0 });
    expect(contagem(marcadas.body.facets.color)).toMatchObject({ roxo: 0 });
    expect(contagem(marcadas.body.facets.seller)).toMatchObject({ 'loja-bruno': 0 });
    // Com a cor marcada, a contagem de loja já considera a cor.
    const porCor = await listar('color=azul&facets=true');
    expect(contagem(porCor.body.facets.seller)).toEqual({ 'loja-ana': 2 });
  });

  // Dado: a listagem com e sem facets=true
  // Quando: a primeira página e o "carregar mais"
  // Então: sem facets=true, nada de contagens; com ele, só na primeira página
  it('AC-129: as contagens só vêm quando pedidas, e só na primeira página @spec:AC-129', async () => {
    expect((await listar('limit=1')).body.facets).toBeNull();
    const primeira = await listar('limit=1&facets=true');
    expect(primeira.body.facets).not.toBeNull();
    const segunda = await listar(`limit=1&facets=true&cursor=${primeira.body.nextCursor}`);
    expect(segunda.status).toBe(200);
    expect(segunda.body.facets).toBeNull();
    expect(segunda.body.data).toHaveLength(1);
  });
});
