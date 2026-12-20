import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './support/admin-test-kit.js';
import { createCategory, createStore, insertListedProduct, type TestStore } from './support/product-test-kit.js';

type Listed = { slug: string };

describe('US-039 — O visitante encontra produtos pelo que escreve', () => {
  let t: TestApp;
  let ana: TestStore;
  let aurora: TestStore;
  let suspensa: TestStore;
  const cat: Record<string, string> = {};

  const buscar = (query: string) => request(t.app.getHttpServer()).get(`/v1/products?${query}`);
  const slugs = async (query: string) => {
    const res = await buscar(query);
    expect(res.status, `${query}: ${JSON.stringify(res.body)}`).toBe(200);
    return (res.body.data as Listed[]).map((item) => item.slug);
  };
  const q = (termo: string, extra = '') => `q=${encodeURIComponent(termo)}${extra}`;
  const produto = (slug: string, title: string, categoria: string, extra: Partial<Parameters<typeof insertListedProduct>[2]> = {}, loja = ana) =>
    insertListedProduct(t.prisma, loja, { slug, title, categoryId: cat[categoria]!, ...extra });

  beforeAll(async () => {
    t = await startTestApp();
    for (const slug of ['calcas', 'camisas', 'saias', 'linho', 'blusas', 'vestidos', 'bolsas']) cat[slug] = await createCategory(t.prisma, slug);
    ana = await createStore(t, 'Ana', cat.vestidos!);
    aurora = await createStore(t, 'Bruno', cat.vestidos!);
    suspensa = await createStore(t, 'Carla', cat.vestidos!, 'SUSPENDED');
    // Renomear a loja refaz o texto de busca dos produtos dela (gatilho, ASM-040).
    await t.prisma.seller.update({ where: { id: aurora.sellerId }, data: { storeName: 'Ateliê Aurora' } });
  });

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    await t.prisma.productImage.deleteMany();
    await t.prisma.productVariant.deleteMany();
    await t.prisma.product.deleteMany();
  });

  // Dado: "Calça Jeans Reta", "Camisa de Linho Off-White" e "Camisas Polo"
  // Quando: o visitante busca "calca", "CAMISA LINHO", "linho camisa" ou "camisas"
  // Então: acentos, maiúsculas, ordem e plural não importam
  // E: quem tem todas as palavras vem antes de quem tem só parte delas
  it('AC-120: acentos, maiúsculas, plurais e ordem das palavras @spec:AC-120 @spec:US-039', async () => {
    await produto('calca', 'Calça Jeans Reta', 'calcas');
    await produto('camisa-linho', 'Camisa de Linho Off-White', 'camisas');
    await produto('camisas-polo', 'Camisas Polo', 'camisas');
    // Uma palavra repetida no título pesa muito, mas quem tem todas as palavras vem antes.
    await produto('so-vestido', 'Vestido Vestido Vestido', 'vestidos');
    await produto('vestido-seda', 'Blusa Leve', 'blusas', { description: 'Combina com vestido de seda.' });

    expect(await slugs(q('calca'))).toEqual(['calca']);
    expect(await slugs(q('CALÇA'))).toEqual(['calca']);
    expect(await slugs(q('CAMISA LINHO'))).toEqual(['camisa-linho', 'camisas-polo']);
    expect(await slugs(q('linho camisa'))).toEqual(['camisa-linho', 'camisas-polo']);
    expect((await slugs(q('camisas'))).toSorted()).toEqual(['camisa-linho', 'camisas-polo']);
    expect(await slugs(q('vestido seda'))).toEqual(['vestido-seda', 'so-vestido']);
  });

  // Dado: "linho" no título, na categoria e só na descrição; e a loja Ateliê Aurora
  // Quando: o visitante busca "linho" e "atelie"
  // Então: título antes de categoria, categoria antes de descrição
  // E: "atelie" acha os produtos da loja
  it('AC-121: título pesa mais que categoria e loja, que pesam mais que a descrição @spec:AC-121', async () => {
    // Criados na ordem inversa da esperada: um empate na nota cairia no desempate pelo id, que
    // poria o mais novo primeiro. Só o peso explica a ordem certa.
    await produto('no-titulo', 'Saia de Linho', 'saias');
    await produto('na-categoria', 'Bata Leve', 'linho');
    await produto('na-descricao', 'Blusa Solta', 'blusas', { description: 'Tecido de linho lavado.' });
    await produto('da-aurora', 'Vestido Rosa', 'vestidos', {}, aurora);
    await produto('outro', 'Vestido Azul', 'vestidos');

    expect(await slugs(q('linho'))).toEqual(['no-titulo', 'na-categoria', 'na-descricao']);
    expect(await slugs(q('atelie'))).toEqual(['da-aurora']);
    expect(await slugs(q('ATELIÊ AURORA'))).toEqual(['da-aurora']);
    // Renomear a categoria ou a loja depois refaz o texto dos produtos dela (gatilhos, ASM-040).
    await t.prisma.category.update({ where: { id: cat.blusas! }, data: { name: 'Batas e túnicas' } });
    expect(await slugs(q('tunica'))).toEqual(['na-descricao']);
    await t.prisma.seller.update({ where: { id: ana.sellerId }, data: { storeName: 'Brechó Ciclo' } });
    expect(await slugs(q('brecho'))).toContain('outro');
    await t.prisma.seller.update({ where: { id: ana.sellerId }, data: { storeName: 'Loja Ana' } });
  });

  // Dado: "Camisa de Linho" e "Vestido Midi"
  // Quando: o visitante busca "camsia" ou "vestdo"
  // Então: vêm os de título parecido, depois dos que casam de verdade
  // E: os parecidos só entram quando os que casam são menos de 5
  it('AC-122: erro de digitação ainda encontra @spec:AC-122', async () => {
    await produto('camisa', 'Camisa de Linho', 'camisas');
    await produto('vestido', 'Vestido Midi', 'vestidos');
    await produto('calca', 'Calça Reta', 'calcas');

    expect(await slugs(q('camsia'))).toEqual(['camisa']);
    expect(await slugs(q('vestdo'))).toEqual(['vestido']);
    expect(await slugs(q('jaqueta'))).toEqual([]);

    // Com 4 que casam de verdade, o parecido entra depois deles; com 5, não entra.
    for (let n = 1; n <= 4; n++) await produto(`bolsa-${n}`, `Bolsa Camsia ${n}`, 'bolsas');
    const com4 = await slugs(q('camsia'));
    expect(com4.slice(0, 4).toSorted()).toEqual(['bolsa-1', 'bolsa-2', 'bolsa-3', 'bolsa-4']);
    expect(com4.slice(4)).toEqual(['camisa']);
    await produto('bolsa-5', 'Bolsa Camsia 5', 'bolsas');
    expect(await slugs(q('camsia'))).not.toContain('camisa');
  });

  // Dado: produtos que casam, em várias situações
  // Quando: o termo é combinado com filtros e ordenações
  // Então: só o visível; os filtros valem; a relevância é o padrão com termo
  // E: relevância sem termo responde 400
  it('AC-123: a busca respeita o que está à venda, os filtros e as ordenações @spec:AC-123', async () => {
    const dia = (n: number) => new Date(Date.UTC(2026, 10, n));
    await produto('vestido-midi', 'Vestido Midi', 'vestidos', { publishedAt: dia(1), variants: [{ size: 'M', priceCents: 15000 }] });
    await produto('vestido', 'Vestido', 'vestidos', { publishedAt: dia(2), variants: [{ size: 'P', priceCents: 9000 }] });
    await produto('rascunho', 'Vestido Rascunho', 'vestidos', { status: 'DRAFT' });
    await produto('da-suspensa', 'Vestido da Suspensa', 'vestidos', {}, suspensa);
    await produto('esgotado', 'Vestido Esgotado', 'vestidos', { variants: [{ size: 'M', stock: 0 }] });
    await produto('outra-categoria', 'Vestido de Festa', 'saias');

    const padrao = await slugs(q('vestido'));
    expect(padrao.toSorted()).toEqual(['outra-categoria', 'vestido', 'vestido-midi']);
    expect(padrao).toEqual(await slugs(q('vestido', '&sort=relevance')));
    expect(await slugs(q('vestido', '&sort=newest&category=vestidos'))).toEqual(['vestido', 'vestido-midi']);
    expect(await slugs(q('vestido', '&sort=price_desc&category=vestidos'))).toEqual(['vestido-midi', 'vestido']);
    expect(await slugs(q('vestido', '&size=M&category=vestidos'))).toEqual(['vestido-midi']);
    expect(await slugs(q('vestido', '&priceMax=10000'))).toEqual(['vestido']);
    expect(await slugs(q('vestido', '&includeSoldOut=true&category=vestidos'))).toContain('esgotado');

    const semTermo = await buscar('sort=relevance');
    expect([semTermo.status, semTermo.body.code, semTermo.body.errors?.[0]?.field]).toEqual([400, 'VALIDATION_FAILED', 'sort']);
  });

  // Dado: termos com sinais, só espaços ou longos demais
  // Quando: o visitante busca cada um
  // Então: nenhum 500; só espaços = sem termo; mais de 100 caracteres = 400 em q
  // E: os sinais são texto comum
  it('AC-124: termo estranho não quebra nada @spec:AC-124', async () => {
    await produto('vestido', 'Vestido Midi', 'vestidos');
    await produto('saia', 'Saia Longa', 'saias');

    for (const termo of ['"vestido', 'vestido & saia', 'vestido | saia', '!vestido', 'vestido:*', '(vestido', "vest'ido", 'vestido -', '<->', '\\']) {
      const res = await buscar(q(termo));
      expect(res.status, termo).toBe(200);
    }
    // O caractere nulo e outros de controle são entrada inválida (400), nunca um 500.
    for (const query of [q('vest\u0000ido'), q('\u0007'), 'category=vest%00idos', 'seller=loja%00ana']) {
      const res = await buscar(query);
      expect([res.status, res.body.code], query).toEqual([400, 'VALIDATION_FAILED']);
    }
    expect(await slugs(q('!vestido'))).toEqual(['vestido']);
    expect(await slugs(q('vestido:*'))).toEqual(['vestido']);
    expect((await slugs(q('   '))).toSorted()).toEqual(['saia', 'vestido']);

    const longo = await buscar(q('a'.repeat(101)));
    expect([longo.status, longo.body.errors?.[0]?.field]).toEqual([400, 'q']);
    expect((await buscar(q('a'.repeat(100)))).status).toBe(200);
  });

  // Dado: 30 produtos que casam, vários com a mesma relevância
  // Quando: o visitante percorre as páginas na relevância
  // Então: os 30 aparecem uma vez cada
  // E: o cursor não vale para outro termo
  it('AC-125: "carregar mais" na ordem de relevância @spec:AC-125', async () => {
    for (let n = 0; n < 30; n++) {
      await produto(`vestido-${n}`, n % 3 === 0 ? `Vestido Midi ${n}` : `Vestido ${n}`, 'vestidos', {
        description: n % 2 ? 'Vestido de algodão.' : '',
      });
    }
    const vistos: string[] = [];
    let cursor: string | null = null;
    let primeiro: string | null = null;
    do {
      const res = await buscar(q('vestido midi', `&limit=7${cursor ? `&cursor=${cursor}` : ''}`));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      vistos.push(...(res.body.data as Listed[]).map((item) => item.slug));
      cursor = res.body.nextCursor;
      primeiro ??= cursor;
    } while (cursor && vistos.length < 100);

    expect(vistos).toHaveLength(30);
    expect(new Set(vistos).size).toBe(30);
    // "midi" no título: todas as palavras; vêm antes dos que só têm "vestido".
    expect(vistos.slice(0, 10).every((slug) => Number(slug.split('-')[1]) % 3 === 0)).toBe(true);

    const outroTermo = await buscar(q('vestido', `&cursor=${primeiro}`));
    expect([outroTermo.status, outroTermo.body.errors?.[0]?.field]).toEqual([400, 'cursor']);
    const semTermo = await buscar(`sort=relevance&cursor=${primeiro}`);
    expect(semTermo.status).toBe(400);
  });
});
