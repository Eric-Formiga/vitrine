import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { appendOrderEvent } from '../src/shared/outbox/outbox.js';
import { OutboxRelay } from '../src/shared/outbox/outbox-relay.js';
import { ENV } from '../src/shared/config/config.module.js';
import type { Env } from '../src/shared/config/env.js';
import { JOB_QUEUE, type JobQueue } from '../src/shared/queue/job-queue.port.js';
import { startTestApp, type TestApp } from './support/admin-test-kit.js';

describe('US-057 — Os fatos saem uma vez, nem que o servidor caia', () => {
  let t: TestApp;
  let relay: OutboxRelay;
  let queue: JobQueue;
  let send: MockInstance<JobQueue['send']>;
  const sentIds = () => send.mock.calls.map(([, data]) => (data as { eventId: string }).eventId);

  beforeAll(async () => {
    t = await startTestApp();
    relay = t.app.get(OutboxRelay);
    queue = t.app.get<JobQueue>(JOB_QUEUE);
  });

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    send?.mockRestore();
    send = vi.spyOn(queue, 'send').mockResolvedValue('job');
    await t.prisma.outboxEvent.deleteMany();
  });

  const append = (type: 'OrderPaid' | 'OrderExpired', orderId = randomUUID()) => t.prisma.$transaction((tx) => appendOrderEvent(tx, type, orderId));

  // Dado: um pedido sendo marcado como pago
  // Quando: a transação grava a mudança, ou falha no meio
  // Então: o OrderPaid nasce na mesma transação: falhou, não há evento; deu certo, há exatamente um
  // E: o mesmo vale para os outros fatos do pedido
  it('AC-176: o evento nasce e morre com a transação de quem o causa @spec:AC-176 @spec:US-057', async () => {
    const orderId = randomUUID();
    await expect(
      t.prisma.$transaction(async (tx) => {
        await appendOrderEvent(tx, 'OrderPaid', orderId);
        throw new Error('falhou depois de gravar');
      }),
    ).rejects.toThrow('falhou depois de gravar');
    expect(await t.prisma.outboxEvent.count()).toBe(0);

    const eventId = await append('OrderPaid', orderId);
    await append('OrderExpired', orderId);
    const eventos = await t.prisma.outboxEvent.findMany({ orderBy: { createdAt: 'asc' } });
    expect(eventos.map((e) => [e.type, e.aggregateType, e.aggregateId, e.payload, e.publishedAt])).toEqual([
      ['OrderPaid', 'Order', orderId, { orderId }, null],
      ['OrderExpired', 'Order', orderId, { orderId }, null],
    ]);
    expect(eventos[0]!.id).toBe(eventId);
  });

  // Dado: eventos não publicados na outbox
  // Quando: o relay roda
  // Então: cada um vira um job na fila do tipo, na ordem, e fica published_at
  // E: dois relays juntos não publicam o mesmo evento; se a fila falhar, o evento fica, com a tentativa contada
  it('AC-177: publica na ordem e marca publicado @spec:AC-177', async () => {
    const ids = [await append('OrderPaid'), await append('OrderExpired'), await append('OrderPaid')];

    expect(await relay.publishPending()).toEqual({ published: 3, failed: false });
    expect(sentIds()).toEqual(ids);
    expect(send.mock.calls.map(([fila]) => fila)).toEqual(['events.OrderPaid', 'events.OrderExpired', 'events.OrderPaid']);
    expect(send.mock.calls.map(([, , options]) => options?.id)).toEqual(ids);
    expect(await t.prisma.outboxEvent.count({ where: { publishedAt: null } })).toBe(0);
    expect(await relay.publishPending()).toEqual({ published: 0, failed: false });
  });

  it('AC-177: dois relays ao mesmo tempo não publicam o mesmo evento @spec:AC-177', async () => {
    for (let i = 0; i < 30; i++) await append('OrderPaid');
    send.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return 'job';
    });

    // Dois processos: duas instâncias do relay, cada uma com a sua transação.
    const outroProcesso = new OutboxRelay(t.prisma, queue, t.app.get<Env>(ENV));
    const rodadas = await Promise.all([relay.publishPending(), outroProcesso.publishPending()]);

    expect(rodadas.reduce((sum, r) => sum + r.published, 0)).toBe(30);
    expect(new Set(sentIds()).size).toBe(30);
    expect(sentIds()).toHaveLength(30);
  });

  it('AC-177: no mesmo processo, uma rodada por vez (o tick e o wake não se atropelam) @spec:AC-177', async () => {
    const ids = [await append('OrderPaid'), await append('OrderPaid')];
    send.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return 'job';
    });

    const [primeira, segunda] = [relay.publishPending(), relay.publishPending()];

    expect(segunda).toBe(primeira);
    expect(await primeira).toEqual({ published: 2, failed: false });
    expect(sentIds()).toEqual(ids);
  });

  it('AC-177: fila fora do ar: o evento fica, com a tentativa contada, e nada passa na frente dele @spec:AC-177', async () => {
    const [primeiro, segundo, terceiro] = [await append('OrderPaid'), await append('OrderPaid'), await append('OrderPaid')];
    send.mockResolvedValueOnce('job').mockRejectedValueOnce(new Error('fila indisponível'));

    expect(await relay.publishPending()).toEqual({ published: 1, failed: true });
    const falhou = await t.prisma.outboxEvent.findUniqueOrThrow({ where: { id: segundo } });
    expect([falhou.publishedAt, falhou.attempts, falhou.lastError]).toEqual([null, 1, 'fila indisponível']);
    expect((await t.prisma.outboxEvent.findUniqueOrThrow({ where: { id: terceiro } })).publishedAt).toBeNull();

    send.mockClear();
    expect(await relay.publishPending()).toEqual({ published: 2, failed: false });
    expect(sentIds()).toEqual([segundo, terceiro]);
    expect(sentIds()).not.toContain(primeiro);
  });

  it('AC-177: a fila de verdade: o job leva o id do evento, e publicar de novo não cria outro @spec:AC-177', async () => {
    send.mockRestore();
    const eventId = await append('OrderPaid');
    relay.wake();
    await vi.waitFor(async () => expect((await t.prisma.outboxEvent.findUniqueOrThrow({ where: { id: eventId } })).publishedAt).not.toBeNull(), { timeout: 10_000 });

    await t.prisma.outboxEvent.update({ where: { id: eventId }, data: { publishedAt: null } });
    await relay.publishPending();
    const jobs = await t.prisma.$queryRaw<{ name: string; data: unknown }[]>`SELECT name, data FROM pgboss.job WHERE id = ${eventId}::uuid`;
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.name).toBe('events.OrderPaid');
    expect(jobs[0]!.data).toMatchObject({ eventId });
    send = vi.spyOn(queue, 'send').mockResolvedValue('job');
  });
});
