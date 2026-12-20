import { Global, Module } from '@nestjs/common';

import { AnnounceChangeService } from './application/announce-change.service.js';
import { SITE_CACHE, STORE_SLUGS } from './application/site-cache.port.js';
import { HttpSiteCache, PrismaStoreSlugs } from './infra/http-site-cache.js';

// Avisos ao site quando o catálogo muda (feature vitrine, ARCHITECTURE §8). Global: o
// catálogo e as lojas anunciam pelo AnnounceChangeService.
@Global()
@Module({
  providers: [
    AnnounceChangeService,
    { provide: SITE_CACHE, useClass: HttpSiteCache },
    { provide: STORE_SLUGS, useClass: PrismaStoreSlugs },
  ],
  exports: [AnnounceChangeService],
})
export class StorefrontCacheModule {}
