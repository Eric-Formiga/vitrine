import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { headers, getToken } = vi.hoisted(() => ({ headers: vi.fn(), getToken: vi.fn() }));

vi.mock('next/headers', () => ({ headers }));
vi.mock('server-only', () => ({}));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ getToken }) }));

import { createApiClient } from '@vitrine/api-client';

import { publicApi } from './public-client';
import { apiFetch, serverApi } from './server-fetch';
import { buildSiteHeaders, fetchWithSiteHeaders, siteHeaders, visitorIpFrom } from './site-headers';

const KEY = 'chave-do-site-com-mais-de-32-caracteres-aleatorios';

/** O pedido do visitante ao site: só importa o X-Forwarded-For. */
const visitante = (forwardedFor: string | null) => headers.mockResolvedValue(new Headers(forwardedFor === null ? {} : { 'x-forwarded-for': forwardedFor }));

/** API de mentira: anota os cabeçalhos de cada chamada que chega, sem rede. */
function apiQueConfere() {
  const chamadas: Headers[] = [];
  const fetchMock = vi.fn(async (input: Request | string, init?: RequestInit) => {
    chamadas.push(input instanceof Request ? input.headers : new Headers(init?.headers));
    return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return chamadas;
}

beforeEach(() => {
  headers.mockReset();
  getToken.mockReset().mockResolvedValue(null);
  vi.stubEnv('SITE_API_KEY', KEY);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('RNF-7 — O IP do visitante a partir do X-Forwarded-For', () => {
  // Dado: um pedido com X-Forwarded-For
  // Então: usa o primeiro IP, IPv4 ou IPv6 puro
  it('RNF-7: usa o primeiro IP da lista, IPv4 ou IPv6 @spec:RNF-7', () => {
    expect(visitorIpFrom('203.0.113.7')).toBe('203.0.113.7');
    expect(visitorIpFrom('203.0.113.7, 10.0.0.1, 10.0.0.2')).toBe('203.0.113.7');
    expect(visitorIpFrom('  203.0.113.7  ,10.0.0.1')).toBe('203.0.113.7');
    expect(visitorIpFrom('2001:db8::1')).toBe('2001:db8::1');
    expect(visitorIpFrom('2001:db8::1, 203.0.113.7')).toBe('2001:db8::1');
    expect(visitorIpFrom('::ffff:203.0.113.7')).toBe('::ffff:203.0.113.7');
  });

  // E: sem porta, lista nem zona
  it('RNF-7: tira a porta e a zona: o que vai para a API é só o endereço @spec:RNF-7', () => {
    expect(visitorIpFrom('203.0.113.7:51234')).toBe('203.0.113.7');
    expect(visitorIpFrom('[2001:db8::1]:443')).toBe('2001:db8::1');
    expect(visitorIpFrom('[2001:db8::1]')).toBe('2001:db8::1');
    expect(visitorIpFrom('fe80::1%eth0')).toBe('fe80::1');
  });

  it('RNF-7: o que não é um IP não vai: vazio, "unknown", texto e números impossíveis @spec:RNF-7', () => {
    for (const ruim of [null, undefined, '', '   ', ',', 'unknown', 'abc', '999.1.1.1', '1.2.3', '203.0.113.7.9', 'for=203.0.113.7', '2001:db8::zz', '203.0.113.7;x']) {
      expect(visitorIpFrom(ruim), String(ruim)).toBeNull();
    }
  });

  it('RNF-7: se o primeiro da lista não é um IP, não pula para o seguinte: o seguinte pode ser do proxy @spec:RNF-7', () => {
    expect(visitorIpFrom('unknown, 203.0.113.7')).toBeNull();
  });
});

describe('RNF-7 — Os cabeçalhos do site para a API', () => {
  it('RNF-7: manda x-site-key e x-visitor-ip, os dois juntos @spec:RNF-7', () => {
    expect(buildSiteHeaders(KEY, '203.0.113.7, 10.0.0.1')).toEqual({ 'x-site-key': KEY, 'x-visitor-ip': '203.0.113.7' });
  });

  // Dado: o site sem SITE_API_KEY
  // Então: não manda os cabeçalhos
  it('RNF-7: sem SITE_API_KEY (ou em branco), não manda os cabeçalhos @spec:RNF-7', () => {
    for (const semChave of [undefined, '', '   ']) expect(buildSiteHeaders(semChave, '203.0.113.7'), String(semChave)).toEqual({});
  });

  it('RNF-7: sem um IP em que dê para confiar, não manda nenhum dos dois, nem a chave sozinha @spec:RNF-7', () => {
    expect(buildSiteHeaders(KEY, null)).toEqual({});
    expect(buildSiteHeaders(KEY, 'unknown')).toEqual({});
  });

  it('RNF-7: lê a chave do ambiente do servidor e o IP da requisição do visitante @spec:RNF-7', async () => {
    visitante('198.51.100.9');

    expect(await siteHeaders()).toEqual({ 'x-site-key': KEY, 'x-visitor-ip': '198.51.100.9' });

    vi.stubEnv('SITE_API_KEY', '');
    expect(await siteHeaders()).toEqual({});
  });

  it('RNF-7: fora de uma requisição (sem cabeçalhos para ler), a chamada segue sem eles, sem lançar @spec:RNF-7', async () => {
    headers.mockRejectedValue(new Error('headers was called outside a request scope'));

    expect(await siteHeaders()).toEqual({});
  });

  it('RNF-7: a chave nunca vem de uma variável NEXT_PUBLIC_ (que iria para o navegador) @spec:RNF-7', async () => {
    vi.stubEnv('SITE_API_KEY', '');
    vi.stubEnv('NEXT_PUBLIC_SITE_API_KEY', KEY);
    visitante('198.51.100.9');

    expect(await siteHeaders()).toEqual({});
  });
});

describe('RNF-7 — Toda chamada do servidor do Next à API leva os cabeçalhos', () => {
  const ESPERADOS = { 'x-site-key': KEY, 'x-visitor-ip': '198.51.100.9' };

  const confere = (chamada: Headers | undefined) => ({
    chave: chamada?.get('x-site-key') ?? null,
    ip: chamada?.get('x-visitor-ip') ?? null,
  });

  it('RNF-7: o cliente público (publicApi) manda a chave e o IP do visitante @spec:RNF-7', async () => {
    const chamadas = apiQueConfere();
    visitante('198.51.100.9, 10.0.0.1');

    await publicApi.GET('/v1/categories');

    expect(confere(chamadas[0])).toEqual({ chave: ESPERADOS['x-site-key'], ip: ESPERADOS['x-visitor-ip'] });
  });

  it('RNF-7: o cliente com login (serverApi) manda a chave e o IP, além do token da sessão @spec:RNF-7', async () => {
    const chamadas = apiQueConfere();
    visitante('198.51.100.9');
    getToken.mockResolvedValue('token-da-sessao');

    await (await serverApi()).GET('/v1/seller/application');

    expect(confere(chamadas[0])).toEqual({ chave: KEY, ip: '198.51.100.9' });
    expect(chamadas[0]?.get('authorization')).toBe('Bearer token-da-sessao');
  });

  it('RNF-7: as chamadas diretas (apiFetch) mandam a chave e o IP, além do token da sessão @spec:RNF-7', async () => {
    const chamadas = apiQueConfere();
    visitante('198.51.100.9');
    getToken.mockResolvedValue('token-da-sessao');

    await apiFetch('/v1/me');

    expect(confere(chamadas[0])).toEqual({ chave: KEY, ip: '198.51.100.9' });
    expect(chamadas[0]?.get('authorization')).toBe('Bearer token-da-sessao');
  });

  // Dado: dois visitantes
  // Então: cada chamada leva o IP do seu visitante, para o limite da API não os juntar
  it('RNF-7: dois visitantes em seguida: cada chamada leva o IP do seu visitante @spec:RNF-7', async () => {
    const chamadas = apiQueConfere();

    visitante('198.51.100.1');
    await publicApi.GET('/v1/categories');
    visitante('198.51.100.2');
    await publicApi.GET('/v1/categories');

    expect(chamadas.map((chamada) => chamada.get('x-visitor-ip'))).toEqual(['198.51.100.1', '198.51.100.2']);
  });

  // Dado: o site sem SITE_API_KEY
  // Então: nenhum cabeçalho vai, em nenhum dos três
  it('RNF-7: sem SITE_API_KEY, nenhuma chamada manda os cabeçalhos, e o resto segue igual @spec:RNF-7', async () => {
    vi.stubEnv('SITE_API_KEY', '');
    const chamadas = apiQueConfere();
    visitante('198.51.100.9');
    getToken.mockResolvedValue('token-da-sessao');

    await publicApi.GET('/v1/categories');
    await (await serverApi()).GET('/v1/seller/application');
    await apiFetch('/v1/me');

    expect(chamadas).toHaveLength(3);
    for (const chamada of chamadas) expect(confere(chamada)).toEqual({ chave: null, ip: null });
    expect(chamadas[1]?.get('authorization')).toBe('Bearer token-da-sessao');
  });

  it('RNF-7: o fetch com cabeçalhos não perde nada do pedido original @spec:RNF-7', async () => {
    visitante('198.51.100.9');
    const recebido: Request[] = [];
    const api = createApiClient('http://api.teste', {
      fetch: fetchWithSiteHeaders(async (request) => {
        recebido.push(request);
        return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    });

    await api.GET('/v1/categories');

    expect(recebido[0]?.url).toBe('http://api.teste/v1/categories');
    expect(recebido[0]?.method).toBe('GET');
    expect(recebido[0]?.headers.get('x-visitor-ip')).toBe('198.51.100.9');
  });
});
