import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { createApp } from '../src/create-app.js';
import { TEST_JWT_PUBLIC_KEY, TEST_WEB_ORIGIN } from './support/clerk-test-kit.js';
import { startTestDatabase, type TestDatabase } from './support/postgres-container.js';

// Critérios (sem feature no .spec: a regra vem do RNF-7 e de ARCHITECTURE §9):
// RL-1  Passou do limite por minuto, o mesmo IP leva 429, e os pedidos de antes passam.
// RL-2  O 429 é problem+json com code RATE_LIMITED, e traz Retry-After (inteiro, de 1 a 60 s).
// RL-3  Toda resposta limitada traz RateLimit-Limit, RateLimit-Remaining e RateLimit-Reset.
// RL-4  O limite é um só por IP, somando todas as rotas.
// RL-5  Ficam fora do limite: /health/* e os webhooks do Clerk e do Asaas; e não gastam o saldo.
// RL-6  O limite vale antes do login: pedido sem token (401) também conta.
// RL-7  Sem TRUST_PROXY_HOPS, o X-Forwarded-For é ignorado (não dá para forjar o IP).
// RL-8  Com TRUST_PROXY_HOPS=1, o IP vem do X-Forwarded-For, e cada IP tem o seu contador.
// RL-9  O limite vem de RATE_LIMIT_PER_MINUTE (a configuração vale; ver também env.spec.ts).
// RL-10 A janela é de 1 minuto e desliza: passou o minuto do pedido mais antigo, abre vaga.
describe('Rate limit por IP', () => {
  let db: TestDatabase;
  const open: INestApplication[] = [];

  beforeAll(async () => {
    db = await startTestDatabase();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await Promise.all(open.splice(0).map((app) => app.close()));
  });

  afterAll(async () => {
    await db?.stop();
  });

  /** Um app novo, com o contador zerado. */
  async function abrir(env: Record<string, string> = {}): Promise<INestApplication> {
    const app = await createApp({
      env: {
        ...process.env,
        DATABASE_URL: db.url,
        CLERK_JWT_KEY: TEST_JWT_PUBLIC_KEY,
        CLERK_AUTHORIZED_PARTIES: TEST_WEB_ORIGIN,
        RUN_WORKER: 'false',
        RATE_LIMIT_PER_MINUTE: '3',
        ...env,
      },
    });
    await app.init();
    open.push(app);
    return app;
  }
  const get = (app: INestApplication, path: string, headers: Record<string, string> = {}) =>
    request(app.getHttpServer()).get(path).set(headers);
  const post = (app: INestApplication, path: string, headers: Record<string, string> = {}) =>
    request(app.getHttpServer()).post(path).set(headers).send({});

  it('RL-1 e RL-9: o limite vem da configuração; passou dele, 429 @spec:RL-1', async () => {
    const app = await abrir({ RATE_LIMIT_PER_MINUTE: '3' });

    const statuses: number[] = [];
    for (let n = 0; n < 5; n++) statuses.push((await get(app, '/v1/categories')).status);

    expect(statuses).toEqual([200, 200, 200, 429, 429]);
  });

  it('RL-9: com outro valor na variável, outro limite @spec:RL-9', async () => {
    const app = await abrir({ RATE_LIMIT_PER_MINUTE: '5' });

    const statuses: number[] = [];
    for (let n = 0; n < 7; n++) statuses.push((await get(app, '/v1/categories')).status);

    expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429]);
  });

  it('RL-2: o 429 é problem+json com code RATE_LIMITED e Retry-After @spec:RL-2', async () => {
    const app = await abrir();
    for (let n = 0; n < 3; n++) await get(app, '/v1/categories');

    const res = await get(app, '/v1/categories');

    expect(res.status).toBe(429);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({
      type: '/problems/rate-limited',
      title: 'Too Many Requests',
      status: 429,
      code: 'RATE_LIMITED',
      instance: '/v1/categories',
      requestId: expect.any(String),
    });
    expect(res.body.detail).toMatch(/Muitos pedidos/);
    const retryAfter = Number(res.headers['retry-after']);
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(res.body.retryAfterSeconds).toBe(retryAfter);
  });

  it('RL-3: as respostas trazem RateLimit-Limit, RateLimit-Remaining e RateLimit-Reset, e não os X-RateLimit @spec:RL-3', async () => {
    const app = await abrir();

    const respostas = [];
    for (let n = 0; n < 4; n++) respostas.push(await get(app, '/v1/categories'));

    expect(respostas.map((r) => r.headers['ratelimit-limit'])).toEqual(['3', '3', '3', '3']);
    expect(respostas.map((r) => r.headers['ratelimit-remaining'])).toEqual(['2', '1', '0', '0']);
    for (const res of respostas) {
      const reset = Number(res.headers['ratelimit-reset']);
      expect(reset, 'reset').toBeGreaterThanOrEqual(1);
      expect(reset, 'reset').toBeLessThanOrEqual(60);
      expect(Object.keys(res.headers).filter((name) => name.startsWith('x-ratelimit'))).toEqual([]);
    }
    // No 429, o tempo de espera é o mesmo nos dois cabeçalhos.
    expect(respostas[3]!.headers['ratelimit-reset']).toBe(respostas[3]!.headers['retry-after']);
    expect(respostas[0]!.headers['retry-after']).toBeUndefined();
  });

  it('RL-4: o limite é um só por IP, somando todas as rotas @spec:RL-4', async () => {
    const app = await abrir();

    const statuses = [
      (await get(app, '/v1/categories')).status,
      (await get(app, '/v1/stores')).status,
      (await get(app, '/v1/products')).status,
      (await get(app, '/v1/categories')).status,
      (await get(app, '/v1/stores')).status,
    ];

    expect(statuses).toEqual([200, 200, 200, 429, 429]);
  });

  it('RL-5: /health e os webhooks ficam fora do limite e não gastam o saldo @spec:RL-5', async () => {
    const app = await abrir();

    for (let n = 0; n < 10; n++) {
      expect((await get(app, '/health/live')).status).toBe(200);
      expect((await get(app, '/health/ready')).status).not.toBe(429);
      expect((await post(app, '/v1/webhooks/clerk')).status).not.toBe(429);
      expect((await post(app, '/v1/webhooks/asaas')).status).not.toBe(429);
    }
    const primeira = await get(app, '/v1/categories');

    // O saldo está intacto: foi o primeiro pedido contado, e sobram 2.
    expect(primeira.status).toBe(200);
    expect(primeira.headers['ratelimit-remaining']).toBe('2');
    // E as rotas isentas não mostram cabeçalhos de limite.
    expect((await get(app, '/health/live')).headers['ratelimit-limit']).toBeUndefined();
  });

  it('RL-6: o limite vale antes do login: pedidos sem token também contam @spec:RL-6', async () => {
    const app = await abrir();

    const statuses: number[] = [];
    for (let n = 0; n < 4; n++) statuses.push((await get(app, '/v1/me')).status);

    expect(statuses).toEqual([401, 401, 401, 429]);
  });

  it('RL-7: sem TRUST_PROXY_HOPS, o X-Forwarded-For é ignorado e não dá para forjar o IP @spec:RL-7', async () => {
    const app = await abrir({ TRUST_PROXY_HOPS: '0' });

    const statuses: number[] = [];
    for (const ip of ['1.1.1.1', '2.2.2.2', '3.3.3.3', '4.4.4.4', '5.5.5.5']) {
      statuses.push((await get(app, '/v1/categories', { 'x-forwarded-for': ip })).status);
    }

    expect(statuses).toEqual([200, 200, 200, 429, 429]);
  });

  it('RL-7: o padrão de TRUST_PROXY_HOPS também é 0 @spec:RL-7', async () => {
    const app = await abrir();

    const statuses: number[] = [];
    for (const ip of ['1.1.1.1', '2.2.2.2', '3.3.3.3', '4.4.4.4']) {
      statuses.push((await get(app, '/v1/categories', { 'x-forwarded-for': ip })).status);
    }

    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it('RL-8: com TRUST_PROXY_HOPS=1, o IP vem do X-Forwarded-For e cada IP tem o seu contador @spec:RL-8', async () => {
    const app = await abrir({ TRUST_PROXY_HOPS: '1' });
    const como = (ip: string) => get(app, '/v1/categories', { 'x-forwarded-for': ip });

    const da1 = [];
    for (let n = 0; n < 4; n++) da1.push((await como('1.1.1.1')).status);
    const da2 = (await como('2.2.2.2')).status;

    expect(da1).toEqual([200, 200, 200, 429]);
    expect(da2).toBe(200);
  });

  it('RL-8: com 1 proxy, vale o IP que o proxy anotou, e não o que o visitante escreveu antes @spec:RL-8', async () => {
    const app = await abrir({ TRUST_PROXY_HOPS: '1' });
    // O proxy acrescenta o IP real no fim: "o que o cliente mandou, o IP real".
    const como = (forjado: string, real: string) => get(app, '/v1/categories', { 'x-forwarded-for': `${forjado}, ${real}` });

    const statuses = [
      (await como('9.9.9.1', '1.1.1.1')).status,
      (await como('9.9.9.2', '1.1.1.1')).status,
      (await como('9.9.9.3', '1.1.1.1')).status,
      // Trocar o IP forjado não libera nada: o real é o mesmo.
      (await como('9.9.9.4', '1.1.1.1')).status,
      // Outro IP real, mesmo forjando o do primeiro: tem o seu saldo.
      (await como('1.1.1.1', '3.3.3.3')).status,
    ];

    expect(statuses).toEqual([200, 200, 200, 429, 200]);
  });

  it('RL-10: a janela é de 1 minuto e desliza; o Retry-After é o tempo até abrir uma vaga @spec:RL-10', async () => {
    // Só o relógio (Date) anda: a rede e os timers de verdade seguem normais.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'));
    const app = await abrir();
    const agora = (segundos: number) => vi.setSystemTime(new Date(Date.UTC(2026, 11, 21, 12, 0, segundos)));

    const nasPrimeiras = [];
    for (let n = 0; n < 3; n++) nasPrimeiras.push((await get(app, '/v1/categories')).status);
    agora(40);
    const aos40 = await get(app, '/v1/categories');
    agora(59);
    const aos59 = await get(app, '/v1/categories');
    agora(61);
    const aos61 = await get(app, '/v1/categories');

    expect(nasPrimeiras).toEqual([200, 200, 200]);
    // Aos 40 s faltam 20 s para o primeiro pedido completar 1 minuto: é o que o cliente deve esperar.
    expect([aos40.status, aos40.headers['retry-after'], aos40.headers['ratelimit-reset']]).toEqual([429, '20', '20']);
    expect([aos59.status, aos59.headers['retry-after']]).toEqual([429, '1']);
    // Passou o minuto dos três primeiros: o IP está livre de novo, sem esperar mais um minuto.
    expect([aos61.status, aos61.headers['ratelimit-remaining']]).toEqual([200, '2']);
  });
});
