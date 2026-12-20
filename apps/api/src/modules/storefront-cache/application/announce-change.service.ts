import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { ENV } from '../../../shared/config/config.module.js';
import type { Env } from '../../../shared/config/env.js';
import { JOB_QUEUE, type JobQueue } from '../../../shared/queue/job-queue.port.js';
import { type CatalogChange, tagsFor } from '../domain/cache-tags.js';
import { SITE_CACHE, type SiteCache, STORE_SLUGS, type StoreSlugs } from './site-cache.port.js';

export const REVALIDATE_QUEUE = 'storefront.revalidate';

// AC-112 e AC-114: o caso de uso grava e, depois do commit, anuncia o que mudou. O aviso
// vai para a fila; o worker resolve as etiquetas e chama o site, com novas tentativas.
// Um aviso que não sai nunca vira erro para quem gravou: no pior caso, a página expira
// sozinha em 5 minutos (ASM-038).
@Injectable()
export class AnnounceChangeService implements OnModuleInit {
  private readonly logger = new Logger('Cache do site');

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Inject(SITE_CACHE) private readonly site: SiteCache,
    @Inject(STORE_SLUGS) private readonly stores: StoreSlugs,
  ) {}

  onModuleInit(): void {
    this.queue.work<CatalogChange>(REVALIDATE_QUEUE, (change) => this.deliver(change));
  }

  /** Nunca lança. Sem SITE_URL e REVALIDATE_SECRET, não faz nada. */
  async announce(change: CatalogChange): Promise<void> {
    if (!this.configured()) return;
    try {
      await this.queue.send(REVALIDATE_QUEUE, change);
    } catch (error) {
      this.logger.warn(
        `aviso ao site não enfileirado (${(error as Error).message}); a página expira sozinha`,
      );
    }
  }

  private async deliver(change: CatalogChange): Promise<void> {
    if (!this.configured()) return;
    const slug = 'sellerId' in change ? await this.stores.slugOf(change.sellerId) : null;
    await this.site.revalidate(tagsFor(change, slug));
  }

  private configured(): boolean {
    return Boolean(this.env.SITE_URL && this.env.REVALIDATE_SECRET);
  }
}
