import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { PgBoss } from 'pg-boss';

import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import type { JobQueue, SendOptions, WorkOptions } from './job-queue.port.js';

const RETRY_START_MS = 5_000;
const SHUTDOWN_TIMEOUT_MS = 30_000;

// Filas no próprio Postgres, schema `pgboss` (ADR-0009), com pool pequeno para o plano gratuito.
@Injectable()
export class PgBossJobQueue implements JobQueue, OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('Filas');
  private readonly boss: PgBoss;
  private readonly handlers = new Map<string, (data: unknown) => Promise<void>>();
  private readonly schedules = new Map<string, string>();
  private readonly options = new Map<string, WorkOptions>();
  private readonly createdQueues = new Set<string>();
  private started = false;
  private retryTimer?: NodeJS.Timeout;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly adapterHost: HttpAdapterHost,
  ) {
    this.boss = new PgBoss({ connectionString: env.DATABASE_URL, schema: 'pgboss', max: 3 });
    this.boss.on('error', (error) => this.logger.error(error.message));
  }

  work<T = unknown>(queue: string, handler: (data: T) => Promise<void>, options?: WorkOptions<T>): void {
    this.handlers.set(queue, handler as (data: unknown) => Promise<void>);
    if (options) this.options.set(queue, options as WorkOptions);
  }

  schedule(queue: string, cron: string): void {
    this.schedules.set(queue, cron);
  }

  async send(queue: string, data: object, options?: SendOptions): Promise<string | null> {
    await this.ensureQueue(queue);
    return options?.id ? this.boss.send(queue, data, { id: options.id }) : this.boss.send(queue, data);
  }

  isReady(): boolean {
    return this.started;
  }

  // Não bloqueia a subida: com o banco fora do ar, a API sobe e tenta de novo depois.
  async onApplicationBootstrap(): Promise<void> {
    await this.tryStart();
  }

  private async tryStart(): Promise<void> {
    try {
      await this.boss.start();
      this.started = true;
      for (const queue of this.handlers.keys()) await this.ensureQueue(queue);
      if (this.env.RUN_WORKER) {
        await this.startConsumers();
        await this.startSchedules();
      }
    } catch (error) {
      this.logger.warn(`filas indisponíveis (${(error as Error).message}); nova tentativa em ${RETRY_START_MS / 1000} s`);
      this.retryTimer = setTimeout(() => void this.tryStart(), RETRY_START_MS);
      this.retryTimer.unref();
    }
  }

  private async startConsumers(): Promise<void> {
    for (const [queue, handler] of this.handlers) {
      const onExhausted = this.options.get(queue)?.onExhausted;
      await this.boss.work(queue, { includeMetadata: true }, async (jobs) => {
        for (const job of jobs) await this.run(job, handler, onExhausted);
      });
    }
  }

  /** Um job. Se esta era a última tentativa e ela falhou, avisa quem pediu (`onExhausted`) e deixa o erro subir. */
  private async run(
    job: { data: unknown; retryCount: number; retryLimit: number },
    handler: (data: unknown) => Promise<void>,
    onExhausted: WorkOptions['onExhausted'],
  ): Promise<void> {
    try {
      await handler(job.data);
    } catch (error) {
      if (onExhausted && job.retryCount >= job.retryLimit) {
        await Promise.resolve(onExhausted(job.data, error)).catch((alertError: Error) => this.logger.error(`alerta falhou: ${alertError.message}`));
      }
      throw error;
    }
  }

  // O agendamento fica gravado no banco (pgboss.schedule): gravar de novo a cada subida só
  // atualiza o cron, e com várias instâncias o pg-boss garante um job por horário.
  private async startSchedules(): Promise<void> {
    for (const [queue, cron] of this.schedules) {
      await this.ensureQueue(queue);
      await this.boss.schedule(queue, cron, null, { tz: 'America/Sao_Paulo' });
    }
  }

  private async ensureQueue(queue: string): Promise<void> {
    if (this.createdQueues.has(queue)) return;
    const options = this.options.get(queue);
    const retry = options && { retryLimit: options.retryLimit, retryDelay: options.retryDelaySeconds, retryBackoff: options.retryBackoff };
    await this.boss.createQueue(queue, retry);
    // createQueue não mexe numa fila que já existe: as opções novas valem pelo updateQueue.
    if (retry) await this.boss.updateQueue(queue, retry);
    this.createdQueues.add(queue);
  }

  // SIGTERM (ADR-0010): 1) para de aceitar requisições novas; 2) espera os jobs em
  // andamento terminarem (até 30 s); 3) só então o Nest segue encerrando o resto.
  async beforeApplicationShutdown(): Promise<void> {
    clearTimeout(this.retryTimer);

    const server = this.adapterHost.httpAdapter?.getHttpServer() as { listening?: boolean; close?: () => void } | undefined;
    if (server?.listening) server.close?.();

    if (this.started) {
      await this.boss.stop({ graceful: true, timeout: SHUTDOWN_TIMEOUT_MS });
      this.started = false;
    }
  }
}
