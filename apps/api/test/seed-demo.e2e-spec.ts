import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { SupabaseStorageGateway } from '../src/modules/media/infra/supabase-storage.gateway.js';
import { StorageNotConfiguredError, StorageProviderError } from '../src/modules/media/application/storage-gateway.port.js';
import { AesDocumentVault } from '../src/modules/sellers/infra/aes-document-vault.js';
import { HttpPhotoSource, LONGEST_SIDE_PX, PhotoDownloadError, type PhotoSource } from '../src/scripts/demo/photo-importer.js';
import { DEMO_PHOTOS, type DemoPhoto, photoIssues } from '../src/scripts/demo/photos.js';
import { demoProductKey, DEMO_PRODUCTS } from '../src/scripts/demo/products.js';
import { DEMO_STORES, ownerEmail } from '../src/scripts/demo/stores.js';
import { seedCategories } from '../src/scripts/seed-categories.js';
import {
  assertDemoCatalog,
  catalogIssues,
  DEMO_CATALOG,
  type DemoCatalog,
  DemoCatalogError,
  DemoSeedError,
  demoEnvIssues,
  seedDemo,
  seedDemoCommand,
  type SeedDemoDeps,
} from '../src/scripts/seed-demo.js';
import { PrismaService } from '../src/shared/prisma/prisma.service.js';
import { startTestDatabase, type TestDatabase } from './support/postgres-container.js';
import { FakeStorage } from './support/storage-test-kit.js';

// Fotos de mentira: o catálogo real, com 1 a 4 fotos de endereços inventados por produto.
// Nada aqui toca a rede nem o Supabase.
function fakePhotosFor(products: DemoCatalog['products']): DemoPhoto[] {
  return products.flatMap((product, index) => {
    const key = demoProductKey(product);
    const count = (index % 4) + 1;
    return Array.from({ length: count }, (_, n): DemoPhoto => ({
      id: `${key.replace('/', '-')}-${n + 1}`,
      product: key,
      // A primeira foto de cada produto mostra a primeira cor; as outras valem para todas.
      color: n === 0 ? product.variants[0]!.color : null,
      sourceUrl: `https://unsplash.com/photos/teste-${index}-${n}`,
      imageUrl: `https://images.unsplash.com/teste-${index}-${n}`,
      author: 'Fotógrafa de Teste',
      license: 'Unsplash License',
      alt: `Foto ${n + 1} de ${product.title}`,
    }));
  });
}

const FAKE_CATALOG: DemoCatalog = { ...DEMO_CATALOG, photos: fakePhotosFor(DEMO_PRODUCTS) };

class FakePhotos implements PhotoSource {
  loaded: string[] = [];
  async load(photo: DemoPhoto) {
    this.loaded.push(photo.id);
    return { body: new Uint8Array([82, 73, 70, 70, 1, 2, 3]), contentType: 'image/webp' as const };
  }
}

describe('US-038 — Seed da demonstração (6 lojas e 48 produtos)', () => {
  let db: TestDatabase;
  let prisma: PrismaService;
  let storage: FakeStorage;
  let photos: FakePhotos;
  let deps: SeedDemoDeps;
  const vault = new AesDocumentVault({ SELLER_DOCUMENT_KEY: Buffer.alloc(32, 7).toString('base64') });

  beforeAll(async () => {
    db = await startTestDatabase();
    prisma = new PrismaService({ DATABASE_URL: db.url });
    await seedCategories(prisma);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await db?.stop();
  });

  /** Apaga o que o seed grava (as categorias ficam), na ordem das chaves estrangeiras. */
  async function wipeDemo(): Promise<void> {
    await prisma.productImage.deleteMany();
    await prisma.upload.deleteMany();
    await prisma.productVariant.deleteMany();
    await prisma.product.deleteMany();
    await prisma.shippingSettings.deleteMany();
    await prisma.seller.deleteMany();
    await prisma.user.deleteMany();
  }

  beforeEach(async () => {
    await wipeDemo();
    storage = new FakeStorage();
    photos = new FakePhotos();
    deps = { prisma, storage, vault, photos };
  });

  const countRows = async () => ({
    users: await prisma.user.count(),
    sellers: await prisma.seller.count(),
    products: await prisma.product.count(),
    uploads: await prisma.upload.count(),
  });
  const nothingWritten = { users: 0, sellers: 0, products: 0, uploads: 0 };

  /** O que o seed deixou no banco, em ordem estável, para comparar antes e depois. */
  async function snapshot() {
    return {
      sellers: await prisma.seller.findMany({ orderBy: { slug: 'asc' } }),
      products: await prisma.product.findMany({ orderBy: [{ sellerId: 'asc' }, { slug: 'asc' }] }),
      variants: await prisma.productVariant.findMany({ orderBy: { sku: 'asc' } }),
      images: await prisma.productImage.findMany({ orderBy: [{ productId: 'asc' }, { position: 'asc' }] }),
      uploads: await prisma.upload.findMany({ orderBy: { path: 'asc' } }),
    };
  }

  // Dado: um banco com as categorias iniciais e o Storage configurado
  // Quando: alguém roda o seed da demonstração
  // Então: 6 lojas aprovadas e 48 produtos publicados, 8 por loja, com grade, estoque e até 4 fotos
  it('AC-116: cria 6 lojas aprovadas e 48 produtos publicados, 8 por loja, com grade, estoque e fotos @spec:AC-116', async () => {
    const result = await seedDemo(deps, FAKE_CATALOG);

    expect(result).toMatchObject({
      stores: { created: 6, existing: 0 },
      products: { created: 48, completed: 0, existing: 0 },
    });
    const sellers = await prisma.seller.findMany({
      include: { products: { include: { variants: true, images: { orderBy: { position: 'asc' } } } }, shipping: true, user: true },
    });
    expect(sellers).toHaveLength(6);
    for (const seller of sellers) {
      expect(seller.status, seller.slug).toBe('APPROVED');
      expect(seller.shipping, seller.slug).not.toBeNull();
      expect(seller.user.roles).toEqual(['customer', 'seller']);
      expect(seller.products, seller.slug).toHaveLength(8);
      for (const product of seller.products) {
        expect(product.status, product.slug).toBe('ACTIVE');
        expect(product.publishedAt, product.slug).not.toBeNull();
        expect(product.variants.length, product.slug).toBeGreaterThan(0);
        expect(product.minPriceCents, product.slug).toBeGreaterThan(0);
        expect(product.images.length, product.slug).toBeGreaterThanOrEqual(1);
        expect(product.images.length, product.slug).toBeLessThanOrEqual(4);
        for (const image of product.images) expect(storage.files.has(image.path), image.path).toBe(true);
      }
    }
    expect(await prisma.product.count({ where: { status: 'ACTIVE' } })).toBe(48);
  });

  // E: entre eles há produtos em promoção, usados, esgotados, com mais de uma cor e de todos os tipos de tamanho
  it('AC-116: a vitrine tem promoção, usados, esgotados, mais de uma cor e os três tipos de tamanho @spec:AC-116', async () => {
    await seedDemo(deps, FAKE_CATALOG);

    const products = await prisma.product.findMany({ include: { variants: { where: { archivedAt: null } }, category: true } });
    const onSale = products.filter((p) => p.variants.some((v) => v.compareAtCents !== null && v.compareAtCents > v.priceCents));
    const soldOut = products.filter((p) => p.variants.every((v) => v.stock === 0));
    const multiColor = products.filter((p) => new Set(p.variants.map((v) => v.color)).size > 1);

    expect(onSale.length).toBeGreaterThanOrEqual(3);
    expect(products.filter((p) => p.condition === 'USED').length).toBeGreaterThanOrEqual(3);
    expect(soldOut.length).toBeGreaterThanOrEqual(3);
    expect(multiColor.length).toBeGreaterThanOrEqual(3);
    expect(new Set(products.map((p) => p.category.sizeType))).toEqual(new Set(['CLOTHING', 'SHOES', 'ONE_SIZE']));
    // O esgotado está publicado mesmo assim: à venda, mas sem unidades.
    for (const product of soldOut) expect(product.status, product.slug).toBe('ACTIVE');
  });

  it('as lojas guardam o CPF cifrado, a chave Pix de teste e uma conta dona que ninguém usa para entrar', async () => {
    await seedDemo(deps, FAKE_CATALOG);

    for (const store of DEMO_STORES) {
      const seller = await prisma.seller.findUniqueOrThrow({ where: { slug: store.slug }, include: { user: true } });
      expect(seller.documentEncrypted).not.toContain(store.cpf);
      expect(vault.open(seller.documentEncrypted)).toBe(store.cpf);
      expect(seller.documentHash).toBe(vault.hash(store.cpf));
      expect(seller.pixKey).toMatch(/^cliente-a0000[1-3]@pix\.bcb\.gov\.br$/);
      expect(seller.pixKeyVerifiedAt).not.toBeNull();
      expect(seller.user.email).toBe(ownerEmail(store));
      expect(seller.user.email.endsWith('.invalid')).toBe(true);
    }
  });

  // Dado: a demonstração criada, com um produto editado e outro arquivado depois
  // Quando: o comando roda de novo
  // Então: nada é duplicado, e as duas mudanças continuam como estavam
  it('AC-117: rodar de novo não duplica nem desfaz o que foi editado ou arquivado @spec:AC-117', async () => {
    await seedDemo(deps, FAKE_CATALOG);
    const [edited, archived] = await prisma.product.findMany({ orderBy: { slug: 'asc' }, take: 2 });
    await prisma.product.update({
      where: { id: edited!.id },
      data: { title: 'Título que a dona escolheu', description: 'Descrição nova.', version: { increment: 1 } },
    });
    await prisma.productVariant.updateMany({ where: { productId: edited!.id }, data: { priceCents: 12345 } });
    await prisma.product.update({
      where: { id: archived!.id },
      data: { status: 'ARCHIVED', archivedAt: new Date(), version: { increment: 1 } },
    });
    const before = await snapshot();
    const sent = storage.puts.length;
    photos.loaded.length = 0;

    const result = await seedDemo(deps, FAKE_CATALOG);

    expect(result).toEqual({
      stores: { created: 0, existing: 6 },
      products: { created: 0, completed: 0, existing: 48 },
      photosSent: 0,
    });
    expect(await snapshot()).toEqual(before);
    expect(storage.puts).toHaveLength(sent);
    expect(photos.loaded).toEqual([]);
    expect(await prisma.product.findUniqueOrThrow({ where: { id: edited!.id } })).toMatchObject({
      title: 'Título que a dona escolheu',
      description: 'Descrição nova.',
    });
    expect(await prisma.product.findUniqueOrThrow({ where: { id: archived!.id } })).toMatchObject({ status: 'ARCHIVED' });
  });

  // Dado: o Storage sem configuração
  // Quando: o comando roda
  // Então: ele para antes de gravar qualquer coisa e diz o que falta
  it('AC-118: sem configuração do Storage, para antes de gravar qualquer coisa e diz o que falta @spec:AC-118', async () => {
    const unconfigured = new SupabaseStorageGateway({ url: undefined, secretKey: undefined, bucket: 'product-images' });

    const run = seedDemo({ ...deps, storage: unconfigured }, FAKE_CATALOG);

    await expect(run).rejects.toThrow(DemoSeedError);
    await expect(run).rejects.toThrow(/SUPABASE_URL.*SUPABASE_SECRET_KEY/);
    expect(await countRows()).toEqual(nothingWritten);
  });

  it('AC-118: o comando sem as variáveis do Storage lista só os nomes que faltam e não grava nada @spec:AC-118', async () => {
    const err: string[] = [];
    const env = { DATABASE_URL: db.url, SELLER_DOCUMENT_KEY: Buffer.alloc(32, 7).toString('base64') };

    const code = await seedDemoCommand(env, { out: () => {}, err: (m) => err.push(m) }, { catalog: FAKE_CATALOG, photos });

    expect(code).toBe(1);
    expect(err.join('\n')).toContain('SUPABASE_URL (ausente)');
    expect(err.join('\n')).toContain('SUPABASE_SECRET_KEY (ausente)');
    expect(err.join('\n')).not.toContain(db.url);
    expect(demoEnvIssues({})).toHaveLength(4);
    expect(await countRows()).toEqual(nothingWritten);
  });

  // Dado: o Storage falhando no meio do envio das fotos
  // Então: nenhum produto fica publicado sem foto, o comando termina com erro e a próxima rodada completa o que faltou
  it('AC-118: com o Storage falhando no meio, nenhum produto fica publicado sem foto e a próxima rodada completa @spec:AC-118', async () => {
    storage.putsBeforeFailure = 20;

    await expect(seedDemo(deps, FAKE_CATALOG)).rejects.toThrow(/Storage fora do ar/);

    const published = await prisma.product.findMany({ where: { status: 'ACTIVE' }, include: { images: true } });
    expect(published.length).toBeGreaterThan(0);
    for (const product of published) expect(product.images.length, product.slug).toBeGreaterThan(0);
    const drafts = await prisma.product.findMany({ where: { status: 'DRAFT' }, include: { images: true } });
    expect(drafts).toHaveLength(1);
    expect(drafts[0]!.images).toHaveLength(0);
    expect(published.length + 1).toBeLessThan(48);

    storage.putsBeforeFailure = null;
    const second = await seedDemo(deps, FAKE_CATALOG);

    expect(second.products).toEqual({ created: 48 - published.length - 1, completed: 1, existing: published.length });
    expect(await prisma.product.count()).toBe(48);
    expect(await prisma.product.count({ where: { status: 'ACTIVE' } })).toBe(48);
    expect(await prisma.product.count({ where: { images: { none: {} } } })).toBe(0);
    expect(await prisma.seller.count()).toBe(6);
    // Cada foto foi enviada uma vez só, e cada arquivo tem o seu registro.
    expect(new Set(storage.puts).size).toBe(storage.puts.length);
    expect(await prisma.upload.count()).toBe(storage.files.size);
  });

  it('AC-118: o comando termina com código 1 e diz como continuar quando o Storage falha no meio @spec:AC-118', async () => {
    storage.putsBeforeFailure = 5;
    const err: string[] = [];
    const env = {
      DATABASE_URL: db.url,
      SELLER_DOCUMENT_KEY: Buffer.alloc(32, 7).toString('base64'),
      SUPABASE_URL: 'https://demo.invalid',
      SUPABASE_SECRET_KEY: 'chave-de-teste',
    };

    const code = await seedDemoCommand(env, { out: () => {}, err: (m) => err.push(m) }, { catalog: FAKE_CATALOG, photos, storage });

    expect(code).toBe(1);
    expect(err.join('\n')).toContain('Rode o comando de novo');
    expect(err.join('\n')).not.toContain('chave-de-teste');
  });

  // Dado: a lista de fotos da demonstração
  // Quando: ela é conferida
  // Então: cada foto tem o autor, o endereço de origem, a licença e o texto alternativo
  it('AC-119: toda foto da lista real tem autor, origem, licença e texto alternativo @spec:AC-119', () => {
    for (const photo of DEMO_PHOTOS) expect(photoIssues(photo), photo.id).toEqual([]);
    // Estrutura do catálogo real (lojas, CPFs, produtos): só a lista de fotos falta se ainda estiver incompleta.
    expect(catalogIssues(FAKE_CATALOG)).toEqual([]);
    expect(catalogIssues(DEMO_CATALOG).filter((issue) => !issue.endsWith('sem nenhuma foto na lista'))).toEqual([]);
  });

  // E: uma foto sem um desses dados impede o comando de rodar
  it.each([
    ['o autor', { author: ' ' }],
    ['o endereço de origem', { sourceUrl: '' }],
    ['a licença', { license: '' as DemoPhoto['license'] }],
    ['o texto alternativo', { alt: '' }],
    ['uma origem fora do Unsplash e do Pexels', { sourceUrl: 'https://exemplo.com/foto' }],
  ])('AC-119: sem %s, o comando não roda e nada é gravado @spec:AC-119', async (_nome, defeito) => {
    const photosWithGap = FAKE_CATALOG.photos.map((photo, i) => (i === 3 ? { ...photo, ...defeito } : photo));
    const catalog: DemoCatalog = { ...FAKE_CATALOG, photos: photosWithGap };

    expect(photoIssues(photosWithGap[3]!)).not.toEqual([]);
    expect(() => assertDemoCatalog(catalog)).toThrow(DemoCatalogError);
    await expect(seedDemo(deps, catalog)).rejects.toThrow(DemoCatalogError);
    expect(storage.puts).toEqual([]);
    expect(await countRows()).toEqual(nothingWritten);
  });

  it('AC-119: produto sem nenhuma foto na lista também impede o comando de rodar @spec:AC-119', async () => {
    const catalog: DemoCatalog = { ...FAKE_CATALOG, photos: FAKE_CATALOG.photos.slice(1) };

    await expect(seedDemo(deps, catalog)).rejects.toThrow(/sem nenhuma foto na lista/);
    expect(await countRows()).toEqual(nothingWritten);
  });

  // ── As peças que o seed usa e que não passam pela rede nos outros testes ──

  it('o importador reduz a foto para no máximo 1600 px no lado maior, em WebP, sem ampliar', async () => {
    const big = await sharp({ create: { width: 3200, height: 2000, channels: 3, background: '#c33' } }).png().toBuffer();
    const small = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#33c' } }).png().toBuffer();
    const answers = [big, small];
    const fetchImpl = (async () =>
      new Response(new Uint8Array(answers.shift()!), { status: 200, headers: { 'content-type': 'image/png' } })) as typeof fetch;
    const source = new HttpPhotoSource(fetchImpl);
    const photo = FAKE_CATALOG.photos[0]!;

    const reduced = await sharp((await source.load(photo)).body).metadata();
    const kept = await sharp((await source.load(photo)).body).metadata();

    expect(reduced).toMatchObject({ format: 'webp', width: LONGEST_SIDE_PX, height: 1000 });
    expect(kept).toMatchObject({ format: 'webp', width: 400, height: 300 });
  });

  it('o importador recusa origem que não responde ou que não devolve imagem', async () => {
    const photo = FAKE_CATALOG.photos[0]!;
    const gone = new HttpPhotoSource((async () => new Response('', { status: 404 })) as typeof fetch);
    const html = new HttpPhotoSource(
      (async () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } })) as typeof fetch,
    );

    await expect(gone.load(photo)).rejects.toThrow(PhotoDownloadError);
    await expect(html.load(photo)).rejects.toThrow(/não é uma imagem/);
  });

  describe('Supabase Storage: envio direto do servidor (put)', () => {
    const configured = (fetchImpl: typeof fetch) =>
      new SupabaseStorageGateway({ url: 'https://abc.supabase.co', secretKey: 'sb_secret_teste', bucket: 'product-images', fetch: fetchImpl });

    it('envia o arquivo com POST, tipo declarado e upsert, na pasta do bucket', async () => {
      const calls: { url: string; init: RequestInit }[] = [];
      const gateway = configured((async (url, init) => {
        calls.push({ url: String(url), init: init! });
        return new Response('{"Key":"x"}', { status: 200 });
      }) as typeof fetch);

      await gateway.put('sellers/s1/demo-a.webp', new Uint8Array([1, 2, 3]), 'image/webp');

      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toBe('https://abc.supabase.co/storage/v1/object/product-images/sellers/s1/demo-a.webp');
      expect(calls[0]!.init.method).toBe('POST');
      expect(calls[0]!.init.headers).toMatchObject({ 'content-type': 'image/webp', 'x-upsert': 'true', apikey: 'sb_secret_teste' });
      expect(await new Response(calls[0]!.init.body).arrayBuffer()).toEqual(new Uint8Array([1, 2, 3]).buffer);
    });

    it('responde erro tipado se o Storage recusa e se não está configurado', async () => {
      const refusing = configured((async () => new Response('{"error":"Unauthorized"}', { status: 401 })) as typeof fetch);
      const unconfigured = new SupabaseStorageGateway({ url: undefined, secretKey: undefined, bucket: 'product-images' });

      await expect(refusing.put('sellers/s1/a.webp', new Uint8Array([1]), 'image/webp')).rejects.toThrow(StorageProviderError);
      await expect(unconfigured.put('sellers/s1/a.webp', new Uint8Array([1]), 'image/webp')).rejects.toThrow(StorageNotConfiguredError);
    });
  });
});
