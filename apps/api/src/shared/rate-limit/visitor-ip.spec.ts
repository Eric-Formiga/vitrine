import { describe, expect, it } from 'vitest';

import { SITE_KEY_HEADER, VISITOR_IP_HEADER, visitorIpFrom } from './visitor-ip.js';

const KEY = 'segredo-do-site-com-mais-de-trinta-e-dois-caracteres';
const headers = (key: string | string[] | undefined, ip: string | string[] | undefined) => ({
  ...(key === undefined ? {} : { [SITE_KEY_HEADER]: key }),
  ...(ip === undefined ? {} : { [VISITOR_IP_HEADER]: ip }),
});

describe('IP do visitante repassado pelo site', () => {
  it('com o segredo certo e um IP válido, devolve o IP, IPv4 ou IPv6', () => {
    expect(visitorIpFrom(headers(KEY, '203.0.113.7'), KEY)).toBe('203.0.113.7');
    expect(visitorIpFrom(headers(KEY, '2001:db8::1'), KEY)).toBe('2001:db8::1');
    expect(visitorIpFrom(headers(KEY, '::ffff:203.0.113.7'), KEY)).toBe('::ffff:203.0.113.7');
  });

  it('sem SITE_API_KEY configurada, o cabeçalho é sempre ignorado', () => {
    expect(visitorIpFrom(headers(KEY, '203.0.113.7'), undefined)).toBeNull();
    expect(visitorIpFrom(headers('', '203.0.113.7'), '')).toBeNull();
    expect(visitorIpFrom(headers(undefined, '203.0.113.7'), undefined)).toBeNull();
  });

  it.each([
    ['sem o segredo', undefined],
    ['segredo vazio', ''],
    ['segredo errado', 'outro-segredo-qualquer-com-mais-de-trinta-e-dois'],
    ['só o começo do segredo', KEY.slice(0, 20)],
    ['segredo com letras a mais', `${KEY}x`],
    ['segredo com uma letra a menos', KEY.slice(0, -1)],
    ['segredo em maiúsculas', KEY.toUpperCase()],
    ['segredo com espaço', ` ${KEY}`],
    ['segredo repetido no cabeçalho', [KEY, KEY]],
  ])('%s: ignora o IP do visitante', (_nome, key) => {
    expect(visitorIpFrom(headers(key, '203.0.113.7'), KEY)).toBeNull();
  });

  it.each([
    ['sem o cabeçalho', undefined],
    ['vazio', ''],
    ['texto qualquer', 'abc'],
    ['IPv4 fora da faixa', '999.1.1.1'],
    ['IPv4 incompleto', '1.2.3'],
    ['IPv4 com zero à esquerda', '01.2.3.4'],
    ['lista de IPs', '1.2.3.4, 5.6.7.8'],
    ['IP com porta', '1.2.3.4:8080'],
    ['IP com espaço', ' 1.2.3.4'],
    ['IPv6 com zona', 'fe80::1%eth0'],
    ['IPv6 inválido', '2001:db8:::1'],
    ['cabeçalho repetido', ['1.2.3.4', '5.6.7.8']],
    ['comprido demais', `1.2.3.4${' '.repeat(100)}`],
  ])('IP do visitante %s: ignora, sem erro', (_nome, ip) => {
    expect(visitorIpFrom(headers(KEY, ip), KEY)).toBeNull();
  });
});
