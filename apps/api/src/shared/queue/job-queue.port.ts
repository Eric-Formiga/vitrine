// Porta das filas: os casos de uso dependem desta interface, não do pg-boss.
// Para escalar, dá para trocar o adapter (ex.: BullMQ + Redis) sem mexer neles (ADR-0009).
/** Novas tentativas de quem processa a fila, gravadas na própria fila do pg-boss. */
export interface WorkOptions {
  retryLimit?: number;
  /** Espera antes da primeira nova tentativa; com `retryBackoff`, dobra a cada uma. */
  retryDelaySeconds?: number;
  retryBackoff?: boolean;
}

export interface JobQueue {
  /** Enfileira um job; devolve o id dele. */
  send(queue: string, data: object): Promise<string | null>;
  /** Registra quem processa a fila. Só consome se RUN_WORKER=true. Chame no onModuleInit. */
  work<T = unknown>(queue: string, handler: (data: T) => Promise<void>, options?: WorkOptions): void;
  /**
   * Põe um job na fila no horário do cron (fuso de São Paulo), ex.: '0 * * * *' = de hora
   * em hora. Como `work`, só vale com RUN_WORKER=true. Chame no onModuleInit.
   */
  schedule(queue: string, cron: string): void;
  /** true quando as filas estão conectadas e prontas. */
  isReady(): boolean;
}

export const JOB_QUEUE = Symbol('JOB_QUEUE');
