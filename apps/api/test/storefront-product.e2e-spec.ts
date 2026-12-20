import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './support/admin-test-kit.js';
import { createCategory, createStore, insertListedProduct, type TestStore } from './support/product-test-kit.js';

const INEXISTENTE = '019a0000-0000-7000-8000-000000000000';

describe('US-034 — O visitante vê o produto (API)', () => {
  let t: TestApp;
  let ana: TestStore;
  let bruno: TestStore;
  let suspensa: TestStore;
  let vestidos: string;

  const http = () => request(t.app.getHttpServer());
  const abrir = (loja: string, produto: string) => http().get(`/v1/stores/${loja}/products/${produto}`);
  const disponibilidade = (id: string) => http().get(`/v1/products/${id}/availability`);

  beforeAll(async () => {
    t = await startTestApp();
    const feminino = await createCategory(t.prisma, 'feminino');
    vestidos = await createCategory(t.prisma, 'vestidos', { parentId: feminino });
    await t.prisma.category.update({
      where: { id: vestidos },
      data: { sizeChart: { columns: ['Tamanho', 'Busto'], rows: [['P', '86']] } },
    });
    ana = await createStore(t, 'Ana', vestidos);
    bruno = await createStore(t, 'Bruno', vestidos);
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

  // Dado: um produto visível
  // Quando: o visitante o pede pela loja e pelo slug
  // Então: vêm as informações, as fotos na ordem, as variantes ativas na ordem dos tamanhos,
  //   a loja e o caminho da categoria com o guia de medidas
  // E: o mesmo slug em duas lojas leva cada um ao seu
  it('AC-099: detalhe do produto pela loja e pelo slug @spec:AC-099 @spec:US-034', async () => {
    const id = await insertListedProduct(t.prisma, ana, {
      slug: 'vestido',
      categoryId: vestidos,
      variants: [
        { size: 'GG', stock: 0 },
        { size: 'M', color: 'Preto', priceCents: 8000, compareAtCents: 10000, stock: 9 },
        { size: 'M', color: 'Azul', stock: 2 },
        { size: 'PP', stock: 1 },
        { size: 'G', archived: true },
      ],
    });
    const { path } = await t.prisma.productImage.findFirstOrThrow({ where: { productId: id } });
    const segunda = path.replace('.webp', '-2.webp');
    await t.prisma.upload.create({ data: { path: segunda, sellerId: ana.sellerId, contentType: 'image/webp', sizeBytes: 1 } });
    await t.prisma.productImage.create({ data: { productId: id, path: segunda, position: 1, alt: 'Costas', color: 'Azul' } });
    const doBruno = await insertListedProduct(t.prisma, bruno, { slug: 'vestido', categoryId: vestidos });

    const res = await abrir('loja-ana', 'vestido');

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { variants, images, ...info } = res.body;
    expect(info).toEqual({
      id,
      slug: 'vestido',
      title: 'vestido',
      description: '',
      condition: 'NEW',
      store: { slug: 'loja-ana', name: 'Loja Ana' },
      category: {
        path: [
          { name: 'feminino', slug: 'feminino' },
          { name: 'vestidos', slug: 'vestidos' },
        ],
        sizeType: 'CLOTHING',
        sizeChart: { columns: ['Tamanho', 'Busto'], rows: [['P', '86']] },
      },
      soldOut: false,
    });
    expect(images).toEqual([
      { url: null, alt: '', color: null },
      { url: null, alt: 'Costas', color: 'Azul' },
    ]);
    expect(variants.map((v: { size: string; color: string }) => `${v.size}/${v.color}`)).toEqual(['PP/Preto', 'M/Azul', 'M/Preto', 'GG/Preto']);
    // Comparação exata: estoque, reservado e SKU não aparecem.
    expect(variants[2]).toEqual({
      id: expect.any(String),
      size: 'M',
      color: 'Preto',
      colorHex: '#000000',
      priceCents: 8000,
      compareAtCents: 10000,
      available: true,
      lowStock: null,
    });

    expect((await abrir('loja-bruno', 'vestido')).body.id).toBe(doBruno);
  });

  // A categoria arquivada depois não tira o produto do ar; só sai do caminho (ASM-034).
  it('AC-099: produto de categoria arquivada continua abrindo, sem o link dela @spec:AC-099', async () => {
    const saias = await createCategory(t.prisma, 'saias', { archived: true });
    await insertListedProduct(t.prisma, ana, { slug: 'saia', categoryId: saias });

    const res = await abrir('loja-ana', 'saia');

    expect(res.status).toBe(200);
    expect(res.body.category.path).toEqual([]);
  });

  // Dado: rascunho, suspenso, arquivado e um ativo de loja suspensa
  // Quando: o visitante pede o detalhe ou a disponibilidade
  // Então: 404 igual ao de um produto inexistente
  // E: o esgotado responde 200, marcado
  it('AC-100: o que não está à venda não existe para o visitante @spec:AC-100', async () => {
    const semRastro = (body: Record<string, unknown>) => ({ ...body, instance: '', requestId: '' });
    const detalheInexistente = await abrir('loja-ana', 'nao-existe');
    const estoqueInexistente = await disponibilidade(INEXISTENTE);
    expect([detalheInexistente.status, detalheInexistente.body.code]).toEqual([404, 'PRODUCT_NOT_FOUND']);
    expect([estoqueInexistente.status, estoqueInexistente.body.code]).toEqual([404, 'PRODUCT_NOT_FOUND']);

    for (const status of ['DRAFT', 'SUSPENDED', 'ARCHIVED', 'ACTIVE'] as const) {
      const loja = status === 'ACTIVE' ? suspensa : ana;
      const slug = `produto-${status.toLowerCase()}`;
      const id = await insertListedProduct(t.prisma, loja, { slug, categoryId: vestidos, status });

      const detalhe = await abrir(status === 'ACTIVE' ? 'loja-carla' : 'loja-ana', slug);
      const estoque = await disponibilidade(id);

      expect(semRastro(detalhe.body), status).toEqual(semRastro(detalheInexistente.body));
      expect(semRastro(estoque.body), status).toEqual(semRastro(estoqueInexistente.body));
    }

    const esgotado = await insertListedProduct(t.prisma, ana, { slug: 'esgotado', categoryId: vestidos, variants: [{ size: 'M', stock: 0 }] });
    expect((await abrir('loja-ana', 'esgotado')).body).toMatchObject({ soldOut: true, variants: [{ available: false }] });
    expect((await disponibilidade(esgotado)).body.soldOut).toBe(true);
  });

  // Dado: 10 no estoque e 10 reservados; 2 livres; 8 livres
  // Quando: o visitante pede a disponibilidade
  // Então: indisponível; disponível com "últimas 2"; disponível, sem a quantidade
  // E: Cache-Control: no-store
  it('AC-101: disponibilidade sempre fresca, sem a quantidade exata @spec:AC-101', async () => {
    const id = await insertListedProduct(t.prisma, ana, {
      slug: 'vestido',
      categoryId: vestidos,
      variants: [
        { size: 'P', stock: 10, reserved: 10 },
        { size: 'M', stock: 5, reserved: 3 },
        { size: 'G', stock: 8 },
        { size: 'GG', stock: 4, reserved: 1 },
        { size: 'XGG', archived: true },
      ],
    });
    const variantes = await t.prisma.productVariant.findMany({ where: { productId: id } });
    const idDe = (size: string) => variantes.find((v) => v.size === size)?.id;

    const res = await disponibilidade(id);

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.soldOut).toBe(false);
    expect(res.body.variants).toHaveLength(4);
    expect(res.body.variants).toEqual(
      expect.arrayContaining([
        { id: idDe('P'), available: false, lowStock: null },
        { id: idDe('M'), available: true, lowStock: 2 },
        { id: idDe('G'), available: true, lowStock: null },
        // 3 livres: já não são "as últimas" (só 1 ou 2).
        { id: idDe('GG'), available: true, lowStock: null },
      ]),
    );

    // A página do produto (em cache) nasce com a mesma disponibilidade.
    const pagina = await abrir('loja-ana', 'vestido');
    const resumo = (list: { id: string; available: boolean; lowStock: number | null }[]) =>
      list.map(({ id: variantId, available, lowStock }) => ({ variantId, available, lowStock })).toSorted((a, b) => a.variantId.localeCompare(b.variantId));
    expect(resumo(pagina.body.variants)).toEqual(resumo(res.body.variants));
  });
});
