import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './support/admin-test-kit.js';
import { createStore, insertListedProduct, type TestStore } from './support/product-test-kit.js';
import { FakeStorage } from './support/storage-test-kit.js';

interface Suggestion {
  id: string;
  slug: string;
  title: string;
  store: { slug: string; name: string };
  coverUrl: string | null;
  priceCents: number;
  compareAtCents: number | null;
  href: string;
}
interface Category {
  name: string;
  slug: string;
  href: string;
}
interface Body {
  products: Suggestion[];
  categories: Category[];
}

describe('US-041 — A caixa de busca sugere enquanto a pessoa digita', () => {
  let t: TestApp;
  let ana: TestStore;
  let aurora: TestStore;
  let suspensa: TestStore;
  const cat: Record<string, string> = {};

  const sugerir = (q?: string) => request(t.app.getHttpServer()).get(q === undefined ? '/v1/search/suggestions' : `/v1/search/suggestions?q=${encodeURIComponent(q)}`);
  const corpo = async (q?: string): Promise<Body> => {
    const res = await sugerir(q);
    expect(res.status, `${q}: ${JSON.stringify(res.body)}`).toBe(200);
    return res.body as Body;
  };
  const slugs = async (q: string) => (await corpo(q)).products.map((product) => product.slug);
  const categorias = async (q: string) => (await corpo(q)).categories.map((category) => category.slug);
  const categoria = (name: string, slug: string, archived = false) =>
    t.prisma.category.create({ data: { name, slug, sizeType: 'CLOTHING', archivedAt: archived ? new Date() : null } }).then((c) => c.id);
  const produto = (slug: string, title: string, categoryId: string, extra: Partial<Parameters<typeof insertListedProduct>[2]> = {}, loja = ana) =>
    insertListedProduct(t.prisma, loja, { slug, title, categoryId, ...extra });

  beforeAll(async () => {
    t = await startTestApp([], { storageGateway: new FakeStorage() });
    cat.vestidos = await categoria('Vestidos', 'vestidos');
    cat.blusas = await categoria('Blusas', 'blusas');
    cat.linho = await categoria('Linho', 'linho');
    ana = await createStore(t, 'Ana', cat.vestidos);
    aurora = await createStore(t, 'Bruno', cat.vestidos);
    suspensa = await createStore(t, 'Carla', cat.vestidos, 'SUSPENDED');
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

  // Dado: os produtos "Vestido Midi" e "Vestido Longo", a categoria "Vestidos" e um vestido em rascunho
  // Quando: o visitante pede sugestões para "vest"
  // Então: vêm os dois produtos, com foto, preço e endereço, e a categoria; o rascunho nunca aparece
  it('AC-130: sugere os produtos visíveis que começam com o termo, com foto, preço e endereço, e as categorias @spec:AC-130 @spec:US-041', async () => {
    const midi = await produto('vestido-midi', 'Vestido Midi', cat.vestidos!, { variants: [{ size: 'M', priceCents: 18900 }, { size: 'G', priceCents: 15900 }] });
    await produto('vestido-longo', 'Vestido Longo', cat.vestidos!, { variants: [{ size: 'M', priceCents: 24900 }] });
    await produto('vestido-rascunho', 'Vestido Rascunho', cat.vestidos!, { status: 'DRAFT' });
    await produto('blusa-lisa', 'Blusa Lisa', cat.blusas!);
    // A variante mais barata é a que dá o preço e o preço "de".
    await t.prisma.productVariant.updateMany({ where: { productId: midi, size: 'G' }, data: { compareAtCents: 19900 } });

    const res = await sugerir('vest');

    expect(res.status).toBe(200);
    expect((res.body as Body).products.map((p) => p.slug).toSorted()).toEqual(['vestido-longo', 'vestido-midi']);
    expect((res.body as Body).categories).toEqual([{ name: 'Vestidos', slug: 'vestidos', href: '/c/vestidos' }]);
    const doMidi = (res.body as Body).products.find((p) => p.slug === 'vestido-midi')!;
    expect(doMidi).toEqual({
      id: midi,
      slug: 'vestido-midi',
      title: 'Vestido Midi',
      store: { slug: 'loja-ana', name: 'Loja Ana' },
      coverUrl: expect.stringMatching(/^https:\/\/storage\.test\/public\/sellers\/.+\.webp$/),
      priceCents: 15900,
      compareAtCents: 19900,
      href: '/loja/loja-ana/vestido-midi',
    });
    // O contrato é exato: nada além dos campos combinados com o site.
    expect(Object.keys(res.body).toSorted()).toEqual(['categories', 'products']);
    expect(Object.keys(doMidi).toSorted()).toEqual(['compareAtCents', 'coverUrl', 'href', 'id', 'priceCents', 'slug', 'store', 'title']);
    expect(Object.keys((res.body as Body).categories[0]!).toSorted()).toEqual(['href', 'name', 'slug']);
  });

  it('AC-130: sem promoção o preço "de" é nulo, e sem foto a capa é nula @spec:AC-130', async () => {
    const id = await produto('vestido-liso', 'Vestido Liso', cat.vestidos!);
    await t.prisma.productImage.deleteMany({ where: { productId: id } });

    const [vestido] = (await corpo('vestido')).products;

    expect(vestido).toMatchObject({ slug: 'vestido-liso', compareAtCents: null, coverUrl: null, priceCents: 19900 });
  });

  // E: com menos de 2 letras a resposta vem vazia, sem consultar o banco
  it.each([[undefined], [''], ['v'], ['  '], [' v '], ['&'], ['%']])('AC-130: q=%j responde vazio @spec:AC-130', async (q) => {
    await produto('vestido-midi', 'Vestido Midi', cat.vestidos!);

    expect(await corpo(q)).toEqual({ products: [], categories: [] });
  });

  it('AC-130: devolve até 6 produtos e até 3 categorias @spec:AC-130', async () => {
    for (let n = 1; n <= 8; n++) await produto(`bolsa-${n}`, `Bolsa Modelo ${n}`, cat.blusas!);
    // "Amplas Bolsas" só tem a palavra no meio, mas vem antes no alfabeto: a ordem por prefixo é que a põe por último.
    for (const nome of ['Bolsas de Couro', 'Bolsas de Palha', 'Bolsas Térmicas', 'Amplas Bolsas', 'Bolsas Pequenas']) {
      await categoria(nome, nome.toLowerCase().replaceAll(' ', '-'));
    }

    const res = await corpo('bols');

    expect(res.products).toHaveLength(6);
    expect(res.categories).toHaveLength(3);
    // Quem começa pelo termo vem antes de quem só tem uma palavra assim.
    expect(res.categories.map((c) => c.slug)).toEqual(['bolsas-de-couro', 'bolsas-de-palha', 'bolsas-pequenas']);
    await t.prisma.category.deleteMany({ where: { slug: { contains: 'bolsas' } } });
  });

  // E: o rascunho nunca aparece
  it('AC-130: só aparece o que está à venda: ativo, de loja aprovada, com variante disponível @spec:AC-130', async () => {
    await produto('saia-ativa', 'Saia Ativa', cat.blusas!);
    await produto('saia-rascunho', 'Saia Rascunho', cat.blusas!, { status: 'DRAFT' });
    await produto('saia-suspensa', 'Saia Suspensa', cat.blusas!, { status: 'SUSPENDED' });
    await produto('saia-arquivada', 'Saia Arquivada', cat.blusas!, { status: 'ARCHIVED' });
    await produto('saia-da-loja-suspensa', 'Saia da Loja Suspensa', cat.blusas!, {}, suspensa);
    await produto('saia-esgotada', 'Saia Esgotada', cat.blusas!, { variants: [{ size: 'M', stock: 0 }] });
    await produto('saia-sem-grade', 'Saia Sem Grade', cat.blusas!, { variants: [{ size: 'M', archived: true }] });
    const reservada = await produto('saia-reservada', 'Saia Reservada', cat.blusas!, { variants: [{ size: 'M', stock: 2 }] });
    await t.prisma.productVariant.updateMany({ where: { productId: reservada }, data: { reserved: 2 } });
    // Basta uma variante com estoque livre: as outras esgotadas não escondem o produto.
    await produto('saia-quase', 'Saia Quase Esgotada', cat.blusas!, { variants: [{ size: 'P', stock: 0 }, { size: 'M', stock: 1 }] });

    expect((await slugs('saia')).toSorted()).toEqual(['saia-ativa', 'saia-quase']);
  });

  it('AC-130: acentos, maiúsculas e a ordem das palavras não atrapalham, e cada palavra é um prefixo @spec:AC-130', async () => {
    await produto('calca-jeans', 'Calça Jeans Reta', cat.blusas!);
    await produto('camisa-linho', 'Camisa de Linho', cat.blusas!);
    await produto('vestido-midi', 'Vestido Midi', cat.vestidos!);
    await produto('vestido-longo', 'Vestido Longo', cat.vestidos!);

    expect(await slugs('CALÇ')).toEqual(['calca-jeans']);
    expect(await slugs('calca')).toEqual(['calca-jeans']);
    expect(await slugs('ca')).toEqual(expect.arrayContaining(['calca-jeans', 'camisa-linho']));
    expect(await slugs('vestido mid')).toEqual(['vestido-midi']);
    expect(await slugs('mid vestido')).toEqual(['vestido-midi']);
    expect(await slugs('jeans re')).toEqual(['calca-jeans']);
    expect(await slugs('xyz')).toEqual([]);
  });

  it('AC-130: o título pesa mais que a categoria e a loja, e a descrição não sugere @spec:AC-130', async () => {
    // Criados na ordem inversa da esperada: um empate cairia no id, que poria o mais novo primeiro.
    await produto('no-titulo', 'Saia de Linho', cat.blusas!);
    await produto('na-categoria', 'Bata Leve', cat.linho!);
    await produto('so-na-descricao', 'Blusa Solta', cat.blusas!, { description: 'Tecido de linho lavado.' });
    await produto('da-loja-aurora', 'Vestido Rosa', cat.vestidos!, {}, aurora);

    expect(await slugs('linh')).toEqual(['no-titulo', 'na-categoria']);
    expect(await slugs('atelie')).toEqual(['da-loja-aurora']);
    expect(await slugs('ATELIÊ AUR')).toEqual(['da-loja-aurora']);
  });

  it('AC-130: as categorias são só as ativas, achadas sem acento por uma palavra do nome @spec:AC-130', async () => {
    await categoria('Moda Praia', 'moda-praia');
    await categoria('Calças', 'calcas');
    await categoria('Calçados', 'calcados');
    await categoria('Casacos Arquivados', 'casacos-arquivados', true);

    expect(await categorias('pra')).toEqual(['moda-praia']);
    expect(await categorias('MODA')).toEqual(['moda-praia']);
    expect(await categorias('calc')).toEqual(['calcados', 'calcas']);
    expect(await categorias('calç')).toEqual(['calcados', 'calcas']);
    expect(await categorias('moda pra')).toEqual(['moda-praia']);
    expect(await categorias('casac')).toEqual([]);
    expect(await categorias('praia moda')).toEqual([]);
    await t.prisma.category.deleteMany({ where: { slug: { in: ['moda-praia', 'calcas', 'calcados', 'casacos-arquivados'] } } });
  });

  // Prefixo seguro: o termo vira só palavras de letras e números, sempre como parâmetro.
  it('AC-130: operadores e aspas do tsquery e do SQL não passam: viram palavras comuns e nunca dão erro @spec:AC-130', async () => {
    await produto('vestido-midi', 'Vestido Midi', cat.vestidos!);
    await produto('vestido-longo', 'Vestido Longo', cat.vestidos!);
    const antes = await t.prisma.product.count();

    for (const q of [
      "vest' OR '1'='1",
      '\'; DROP TABLE products; --',
      'vest & !(longo) | <-> :* \\',
      '%%',
      '_ _',
      'vest:*',
      'vest:*A',
      '"vest',
      'vestido (',
      '!!',
      '((',
      'a & b',
      '<->',
    ]) {
      const res = await sugerir(q);
      expect(res.status, q).toBe(200);
    }

    // "OR", "1" e "DROP" são palavras comuns, que nenhum título tem: a condição não vira "tudo".
    expect(await slugs("vest' OR '1'='1")).toEqual([]);
    expect(await slugs('vest:*')).toHaveLength(2);
    // O "!" não nega nada: "vest & !(longo)" são só as palavras "vest" e "longo".
    expect(await slugs('vest & !(longo)')).toEqual(['vestido-longo']);
    expect(await slugs('%%')).toEqual([]);
    expect(await t.prisma.product.count()).toBe(antes);
  });

  it('AC-130: caractere de controle ou mais de 100 caracteres é 400, como na busca por texto @spec:AC-130', async () => {
    for (const q of ['\u0000vest', 'ves\u0000t', 'vest\u0007', 've\nst', 'vest\u007f', '\u001fvest']) {
      const res = await sugerir(q);
      expect([res.status, res.body.code, res.body.errors?.[0]?.field], JSON.stringify(q)).toEqual([400, 'VALIDATION_FAILED', 'q']);
    }
    const longo = await sugerir('a'.repeat(101));
    expect([longo.status, longo.body.errors?.[0]?.field]).toEqual([400, 'q']);
    expect((await sugerir('a'.repeat(100))).status).toBe(200);
  });

  it('AC-130: a rota é pública e a resposta nunca fica em cache @spec:AC-130', async () => {
    await produto('vestido-midi', 'Vestido Midi', cat.vestidos!);

    const com = await sugerir('vest');
    const vazia = await sugerir('v');
    const invalida = await sugerir('\u0000');

    // Sem Authorization nenhum: nada de 401.
    expect(com.status).toBe(200);
    expect(com.headers['cache-control']).toBe('no-store');
    expect(vazia.headers['cache-control']).toBe('no-store');
    expect(invalida.status).toBe(400);
  });
});
