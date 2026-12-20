import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { REVALIDATE_QUEUE } from '../src/modules/storefront-cache/application/announce-change.service.js';
import { createPerson, startTestApp, type TestApp, type TestPerson } from './support/admin-test-kit.js';
import { createCategory, createStore, insertListedProduct, type TestStore } from './support/product-test-kit.js';
import { FakeStorage } from './support/storage-test-kit.js';

const SEGREDO = 'segredo-de-teste-do-cache-do-site-0123456789';

/** O site, de mentira mas de verdade: um servidor HTTP que anota cada aviso recebido. */
class FakeSite {
  readonly received: { secret: string | undefined; tags: string[] }[] = [];
  /** Quantas respostas 500 dar antes de aceitar (para provar que a fila tenta de novo). */
  failNext = 0;
  private server!: Server;

  async start(): Promise<string> {
    this.server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        if (req.url !== '/api/revalidate' || req.method !== 'POST') return void res.writeHead(404).end();
        if (this.failNext > 0) {
          this.failNext--;
          return void res.writeHead(500).end();
        }
        this.received.push({ secret: req.headers['x-revalidate-secret'] as string | undefined, tags: JSON.parse(body).tags });
        res.writeHead(200).end('{}');
      });
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  /** Quantos avisos chegaram com exatamente estas etiquetas (em qualquer ordem). */
  count(tags: string[]): number {
    const wanted = JSON.stringify(tags.toSorted());
    return this.received.filter((r) => JSON.stringify(r.tags.toSorted()) === wanted).length;
  }

  /**
   * Espera até `times` avisos com estas etiquetas. Contar, em vez de procurar um, impede
   * que o aviso atrasado de um passo anterior seja tomado pelo do passo atual.
   */
  async waitFor(tags: string[], times = 1, timeoutMs = 15_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.count(tags) >= times) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`nenhum aviso com ${tags.join(', ')}; recebidos: ${JSON.stringify(this.received)}`);
  }
}

describe('US-037 — O que muda na loja aparece logo no site', () => {
  const site = new FakeSite();
  const storage = new FakeStorage();
  let t: TestApp;
  let ana: TestStore;
  let admin: TestPerson;
  let vestidos: string;
  const http = () => request(t.app.getHttpServer());
  const versao = async (id: string) => (await t.prisma.product.findUniqueOrThrow({ where: { id } })).version;
  const comoAna = <T extends request.Test>(req: T) => req.set('authorization', ana.auth);
  const jobs = async () =>
    (await t.prisma.$queryRawUnsafe<{ count: number }[]>(`SELECT count(*)::int AS count FROM pgboss.job WHERE name = '${REVALIDATE_QUEUE}'`))[0]?.count ?? 0;

  beforeAll(async () => {
    process.env.SITE_URL = await site.start();
    process.env.REVALIDATE_SECRET = SEGREDO;
    t = await startTestApp([], { storageGateway: storage });
    vestidos = await createCategory(t.prisma, 'vestidos');
    ana = await createStore(t, 'Ana', vestidos);
    admin = await createPerson(t.prisma, 'Admin', ['customer', 'admin']);
  });

  afterAll(async () => {
    delete process.env.SITE_URL;
    delete process.env.REVALIDATE_SECRET;
    await t?.close();
    await site.stop();
  });

  beforeEach(async () => {
    site.received.length = 0;
    site.failNext = 0;
    // Cada teste começa com a loja aprovada, mesmo que outro tenha parado no meio.
    await t.prisma.seller.update({ where: { id: ana.sellerId }, data: { status: 'APPROVED', suspendedAt: null, suspensionReason: null } });
  });

  // Dado: um produto visível
  // Quando: o vendedor publica, edita, troca a grade ou as fotos ou arquiva; o admin suspende
  //   ou reativa o produto ou a loja; uma categoria muda
  // Então: a API avisa o site do que mudou
  // E: uma escrita recusada não gera aviso
  it('AC-112: cada mudança no catálogo avisa o site, com as etiquetas certas @spec:AC-112 @spec:US-037', async () => {
    const criado = await comoAna(http().post('/v1/seller/products')).send({ title: 'Vestido Aviso', categoryId: vestidos, condition: 'NEW' });
    const id = criado.body.id as string;
    const etiquetas = ['catalog', `product:${id}`, 'store:loja-ana'];
    // A versão é lida antes de montar a requisição: dar await num Test do supertest já o envia.
    const ifMatch = async () => `"${await versao(id)}"`;

    // Escrita recusada (412) não avisa nada.
    const recusada = await comoAna(http().patch(`/v1/seller/products/${id}`)).set('if-match', '"99"').send({ title: 'Outro nome' });
    expect(recusada.status).toBe(412);

    const grade = await comoAna(http().put(`/v1/seller/products/${id}/variants`)).set('if-match', await ifMatch()).send({
      variants: [{ size: 'M', color: 'Preto', colorHex: '#000000', priceCents: 10000, stock: 3, weightGrams: 300 }],
    });
    expect(grade.status, JSON.stringify(grade.body)).toBe(200);
    await site.waitFor(etiquetas, 1);

    const path = `sellers/${ana.sellerId}/aviso.webp`;
    await t.prisma.upload.create({ data: { path, sellerId: ana.sellerId, contentType: 'image/webp', sizeBytes: 1000 } });
    storage.upload(path);
    const fotos = await comoAna(http().put(`/v1/seller/products/${id}/images`)).set('if-match', await ifMatch()).send({ images: [{ path }] });
    expect(fotos.status, JSON.stringify(fotos.body)).toBe(200);
    await site.waitFor(etiquetas, 2);
    let avisos = 2;

    for (const passo of [
      async () => comoAna(http().post(`/v1/seller/products/${id}/publish`)).set('if-match', await ifMatch()).send(),
      async () => comoAna(http().patch(`/v1/seller/products/${id}`)).set('if-match', await ifMatch()).send({ title: 'Vestido Aviso Novo' }),
      () => http().post(`/v1/admin/products/${id}/suspend`).set('authorization', admin.auth).send({ reason: 'Foto de outra peça.' }),
      () => http().post(`/v1/admin/products/${id}/reinstate`).set('authorization', admin.auth).send(),
      async () => comoAna(http().delete(`/v1/seller/products/${id}`)).set('if-match', await ifMatch()).send(),
    ]) {
      const res = await passo();
      expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
      await site.waitFor(etiquetas, ++avisos);
    }

    const loja = ['catalog', 'store:loja-ana'];
    expect((await http().post(`/v1/admin/sellers/${ana.sellerId}/suspend`).set('authorization', admin.auth).send({ reason: 'Teste.' })).status).toBe(200);
    await site.waitFor(loja, 1);
    expect((await http().post(`/v1/admin/sellers/${ana.sellerId}/reinstate`).set('authorization', admin.auth).send()).status).toBe(200);
    await site.waitFor(loja, 2);

    const categoria = await http().patch(`/v1/admin/categories/${vestidos}`).set('authorization', admin.auth).send({ name: 'Vestidos e saias' });
    expect(categoria.status).toBe(200);
    await site.waitFor(['catalog', 'categories']);

    expect(site.received.every((r) => r.secret === SEGREDO)).toBe(true);
    // Um aviso por escrita aceita, nenhum a mais: a recusada (412) não avisou nada.
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect([site.count(etiquetas), site.count(loja)]).toEqual([avisos, 2]);
    // Nenhum aviso da escrita recusada: o título dela nunca foi gravado.
    expect((await t.prisma.product.findUniqueOrThrow({ where: { id } })).title).toBe('Vestido Aviso Novo');
  });

  // Dado: o site fora do ar, ou a API sem o endereço e o segredo do site
  // Quando: o vendedor grava uma mudança
  // Então: a gravação funciona; com o site fora do ar, o aviso é tentado de novo pela fila
  it('AC-114: o site fora do ar não atrapalha o vendedor e o aviso é tentado de novo @spec:AC-114', async () => {
    const id = await insertListedProduct(t.prisma, ana, { slug: 'fora-do-ar', categoryId: vestidos });
    site.failNext = 2;

    const res = await comoAna(http().patch(`/v1/seller/products/${id}`)).set('if-match', `"${await versao(id)}"`).send({ title: 'Mudou' });

    expect(res.status).toBe(200);
    await site.waitFor(['catalog', `product:${id}`, 'store:loja-ana'], 1, 30_000);
    expect(site.failNext).toBe(0);

    // Sem SITE_URL e REVALIDATE_SECRET: grava normalmente e não põe nada na fila.
    delete process.env.SITE_URL;
    delete process.env.REVALIDATE_SECRET;
    const semSite = await startTestApp([], { storageGateway: storage });
    try {
      const vestidosB = await createCategory(semSite.prisma, 'vestidos');
      const bia = await createStore(semSite, 'Bia', vestidosB);
      const outro = await insertListedProduct(semSite.prisma, bia, { slug: 'sem-site', categoryId: vestidosB });
      const gravado = await request(semSite.app.getHttpServer())
        .patch(`/v1/seller/products/${outro}`)
        .set('authorization', bia.auth)
        .set('if-match', '"1"')
        .send({ title: 'Mudou sem site' });
      expect(gravado.status).toBe(200);
      const naFila = await semSite.prisma.$queryRawUnsafe<{ count: number }[]>(
        `SELECT count(*)::int AS count FROM pgboss.job WHERE name = '${REVALIDATE_QUEUE}'`,
      );
      expect(naFila[0]?.count ?? 0).toBe(0);
    } finally {
      await semSite.close();
      process.env.SITE_URL = 'http://127.0.0.1:1';
      process.env.REVALIDATE_SECRET = SEGREDO;
    }
  });

  // Dado: um produto com 10 unidades
  // Quando: o estoque vai de 10 para 7, depois para 0 e depois para 5
  // Então: só a segunda e a terceira mudança avisam o site
  it('AC-115: o estoque só avisa quando o produto esgota ou volta @spec:AC-115', async () => {
    const id = await insertListedProduct(t.prisma, ana, { slug: 'estoque', categoryId: vestidos, variants: [{ size: 'M', stock: 10 }] });
    const variante = await t.prisma.productVariant.findFirstOrThrow({ where: { productId: id } });
    const ajustar = (body: object) => comoAna(http().patch(`/v1/seller/variants/${variante.id}/stock`)).send(body);
    const antes = await jobs();

    expect((await ajustar({ delta: -3 })).body.stock).toBe(7);
    expect(await jobs()).toBe(antes);
    expect((await ajustar({ absolute: 0 })).body.stock).toBe(0);
    expect(await jobs()).toBe(antes + 1);
    expect((await ajustar({ delta: 5 })).body.stock).toBe(5);
    expect(await jobs()).toBe(antes + 2);
    expect((await ajustar({ delta: 1 })).body.stock).toBe(6);
    expect(await jobs()).toBe(antes + 2);
  });
});
