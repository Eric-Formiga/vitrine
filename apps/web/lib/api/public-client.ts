import { createApiClient } from '@vitrine/api-client';

import { fetchWithSiteHeaders } from './site-headers';

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3333';

// Cliente tipado para as rotas públicas da API (catálogo, categorias), sem token.
// Os tipos vêm do contrato OpenAPI (ADR-0008): se a API mudar, o typecheck do site acusa.
// Só roda no servidor do Next: a cada chamada vão o IP do visitante e a chave do site (site-headers.ts).
export const publicApi = createApiClient(API_URL, { fetch: fetchWithSiteHeaders() });
