import { type BeforeApplicationShutdown, Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';

import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { JOB_QUEUE, type JobQueue } from '../queue/job-queue.port.js';
import type { OutboxTransaction } from './outbox.js';
import { type OrderEventType, eventQueue } from './order-events.js';

const BATCH = 100;
export const RELAY_INTERVAL_MS = 10_000;

interface PendingEvent {
  id: string;
  type: string;
  payload: Record<string, unknown>;
}

/** O que uma rodada fez: quantos saíram e se parou num erro (o resto fica para a próxima). */
export interface RelayRound {
  published: number;
  failed: boolean;
}

// Relay da outbox (feature confirmacao, AC-177): publica os eventos pendentes nas filas do
// pg-boss, na ordem em que foram gravados, e marca `published_at`. Roda a cada 10 s e logo depois
// de cada gravação (`wake`). Dois relays ao mesmo tempo não pegam o mesmo evento (`SKIP LOCKED`),
// e o id do job é o id do evento: uma publicação repetida não cria outro job.
@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('Outbox');
  private timer?: NodeJS.Timeout;
  /** A rodada em andamento neste processo: uma por vez, para a ordem valer (sugestão do Revisor). */
  private running?: Promise<RelayRound>;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.env.RUN_WORKER) return;
    this.timer = setInterval(() => this.wake(), RELAY_INTERVAL_MS);
    this.timer.unref();
  }

  // Antes de o pg-boss parar (o beforeApplicationShutdown dele roda junto): nenhuma rodada nova.
  beforeApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  /** Publica agora, sem esperar a próxima rodada. Nunca lança: o que falhar sai na próxima. */
  wake(): void {
    this.publishPending().catch((error: Error) => this.logger.warn(`outbox: rodada interrompida (${error.message})`));
  }

  /** Uma rodada. Se já há uma em andamento neste processo, devolve a mesma, sem abrir outra. */
  publishPending(): Promise<RelayRound> {
    this.running ??= this.round().finally(() => (this.running = undefined));
    return this.running;
  }

  private async round(): Promise<RelayRound> {
    return this.prisma.$transaction(
      async (tx) => {
        const pending = await tx.$queryRaw<PendingEvent[]>`
          SELECT id::text, type, payload FROM outbox_events
          WHERE published_at IS NULL
          ORDER BY created_at, id
          LIMIT ${BATCH}
          FOR UPDATE SKIP LOCKED`;
        const published: string[] = [];
        for (const event of pending) {
          try {
            await this.queue.send(eventQueue(event.type as OrderEventType), { ...event.payload, eventId: event.id }, { id: event.id });
            published.push(event.id);
          } catch (error) {
            // Para na primeira falha: o seguinte não pode sair antes deste.
            await tx.$executeRaw`UPDATE outbox_events SET attempts = attempts + 1, last_error = ${(error as Error).message.slice(0, 500)} WHERE id = ${event.id}::uuid`;
            await this.markPublished(tx, published);
            return { published: published.length, failed: true };
          }
        }
        await this.markPublished(tx, published);
        return { published: published.length, failed: false };
      },
      { timeout: 30_000 },
    );
  }

  private async markPublished(tx: OutboxTransaction, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await tx.$executeRaw`UPDATE outbox_events SET published_at = now() WHERE id = ANY(${ids}::uuid[])`;
  }
}
