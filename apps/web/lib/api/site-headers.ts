import { isIP } from 'node:net';

import { headers } from 'next/headers';

// O servidor do site chama a API sempre do mesmo IP. Sem ajuda, o limite de pedidos por IP da API
// juntaria todos os visitantes num balde só. Por isso, em toda chamada do servidor do Next à API,
// vão dois cabeçalhos: `x-site-key` (a chave que prova que quem chama é o site) e `x-visitor-ip`
// (o IP do visitante). A API só confia no IP quando a chave confere.
//
// SITE_API_KEY é variável só do servidor (nunca NEXT_PUBLIC_), com 32 caracteres ou mais.
// Sem ela, ou sem um IP que dê para confiar, nenhum dos dois cabeçalhos vai.

export const SITE_KEY_HEADER = 'x-site-key';
export const VISITOR_IP_HEADER = 'x-visitor-ip';

// "[2001:db8::1]:443" → "2001:db8::1"; "203.0.113.7:5000" → "203.0.113.7"; "fe80::1%eth0" → "fe80::1".
function bareAddress(raw: string): string {
  const entry = raw.trim();
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(entry);
  const withoutPort = bracketed?.[1] ?? (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(entry) ? entry.slice(0, entry.lastIndexOf(':')) : entry);
  return withoutPort.replace(/%.*$/, '');
}

/**
 * O IP do visitante a partir do `X-Forwarded-For`: o primeiro da lista, sem porta nem zona, e só se
 * for um IPv4 ou IPv6 de verdade. Qualquer outra coisa (vazio, "unknown", texto) vira `null`.
 */
export function visitorIpFrom(forwardedFor: string | null | undefined): string | null {
  const first = forwardedFor?.split(',')[0];
  if (!first) return null;
  const address = bareAddress(first);
  return isIP(address) === 0 ? null : address;
}

/** Os cabeçalhos do site para a API; vazio quando falta a chave ou o IP. */
export function buildSiteHeaders(siteKey: string | undefined, forwardedFor: string | null | undefined): Record<string, string> {
  const key = siteKey?.trim();
  const ip = visitorIpFrom(forwardedFor);
  if (!key || !ip) return {};
  return { [SITE_KEY_HEADER]: key, [VISITOR_IP_HEADER]: ip };
}

/**
 * Os cabeçalhos desta requisição do visitante. Fora de uma requisição (no build, por exemplo) não há
 * visitante: devolve vazio, e a chamada à API segue como antes.
 */
export async function siteHeaders(): Promise<Record<string, string>> {
  try {
    return buildSiteHeaders(process.env.SITE_API_KEY, (await headers()).get('x-forwarded-for'));
  } catch {
    return {};
  }
}

/** Um `fetch` para o `createApiClient` que acrescenta os cabeçalhos do site a cada chamada. */
export function fetchWithSiteHeaders(
  inner: (request: Request) => Promise<Response> = (request) => fetch(request),
): (request: Request) => Promise<Response> {
  return async (request) => {
    for (const [name, value] of Object.entries(await siteHeaders())) request.headers.set(name, value);
    return inner(request);
  };
}
