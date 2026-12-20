import { Inject, Injectable } from '@nestjs/common';

import { ENV } from '../../../shared/config/config.module.js';
import type { Env } from '../../../shared/config/env.js';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import type { SiteCache, StoreSlugs } from '../application/site-cache.port.js';

const TIMEOUT_MS = 5_000;

/** Cabeçalho com o segredo combinado; o site compara em tempo constante. */
export const REVALIDATE_SECRET_HEADER = 'x-revalidate-secret';

// POST {SITE_URL}/api/revalidate com as etiquetas. Resposta fora de 2xx, ou o site sem
// responder em 5 s, lança: o pg-boss tenta o job de novo.
@Injectable()
export class HttpSiteCache implements SiteCache {
  constructor(@Inject(ENV) private readonly env: Env) {}

  async revalidate(tags: readonly string[]): Promise<void> {
    const response = await fetch(new URL('/api/revalidate', this.env.SITE_URL), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [REVALIDATE_SECRET_HEADER]: this.env.REVALIDATE_SECRET ?? '',
      },
      body: JSON.stringify({ tags }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`o site respondeu ${response.status}`);
  }
}

// Só o slug, de uma linha: as páginas da loja são endereçadas por ele.
@Injectable()
export class PrismaStoreSlugs implements StoreSlugs {
  constructor(private readonly prisma: PrismaService) {}

  async slugOf(sellerId: string): Promise<string | null> {
    const row = await this.prisma.seller.findUnique({
      where: { id: sellerId },
      select: { slug: true },
    });
    return row?.slug ?? null;
  }
}
