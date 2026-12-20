import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { isIP } from 'node:net';

// O site (Next) chama a API do servidor dele, de um IP só: sem ajuda, todos os visitantes
// dividiriam o mesmo limite de pedidos. Então o servidor do site manda, junto com um segredo que
// só ele e a API conhecem, o IP de quem está navegando. Sem o segredo certo, o cabeçalho vale
// nada: qualquer um pode escrever `x-visitor-ip`, e o limite não pode depender disso.

/** O segredo combinado entre o site e a API (SITE_API_KEY, o mesmo valor nos dois). */
export const SITE_KEY_HEADER = 'x-site-key';
/** O IP do visitante, IPv4 ou IPv6, como o servidor do site o enxergou. */
export const VISITOR_IP_HEADER = 'x-visitor-ip';

/** O maior endereço IPv6 por extenso tem 45 caracteres (IPv4 mapeado). */
const IP_MAX_LENGTH = 45;

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/** Compara em tempo constante: a resposta não diz quantos caracteres do segredo estavam certos. */
function sameSecret(sent: string, expected: string): boolean {
  return timingSafeEqual(sha256(sent), sha256(expected));
}

/** Só uma linha de cabeçalho com um valor; repetido ou ausente não vale. */
function single(headers: IncomingHttpHeaders, name: string): string | null {
  const value = headers[name];
  return typeof value === 'string' && value !== '' ? value : null;
}

/** IPv4 ou IPv6 válido, sozinho: sem espaço, sem lista, sem zona (`%eth0`). */
function validIp(value: string): boolean {
  return value.length <= IP_MAX_LENGTH && !value.includes('%') && isIP(value) !== 0;
}

/**
 * O IP do visitante, se quem chamou é o site (segredo certo) e mandou um IP válido; senão nulo, e
 * o limite usa o IP de quem chamou, como sempre. Nunca é erro: segredo ausente, errado ou
 * IP inválido só fazem o cabeçalho ser ignorado. Sem SITE_API_KEY configurada, ele é sempre ignorado.
 */
export function visitorIpFrom(headers: IncomingHttpHeaders, siteApiKey: string | undefined): string | null {
  if (!siteApiKey) return null;
  const key = single(headers, SITE_KEY_HEADER);
  if (key === null || !sameSecret(key, siteApiKey)) return null;
  const ip = single(headers, VISITOR_IP_HEADER);
  return ip !== null && validIp(ip) ? ip : null;
}
