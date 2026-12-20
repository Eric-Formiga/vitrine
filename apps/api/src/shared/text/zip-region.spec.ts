import { describe, expect, it } from 'vitest';

import { normalizeZip, regionOfZip, stateOfZip } from './zip-region.js';

describe('região do frete pelo CEP', () => {
  it('AC-148: cada CEP cai na região do estado, sem serviço externo @spec:AC-148', () => {
    const casos: [string, string, string][] = [
      ['01310100', 'SP', 'SE'], ['20040002', 'RJ', 'SE'], ['30130010', 'MG', 'SE'], ['40020000', 'BA', 'NE'],
      ['70040010', 'DF', 'CO'], ['69005010', 'AM', 'N'], ['80010000', 'PR', 'S'], ['90010000', 'RS', 'S'],
      ['69301000', 'RR', 'N'], ['73700000', 'GO', 'CO'], ['76801000', 'RO', 'N'], ['68900000', 'AP', 'N'],
      ['29000000', 'ES', 'SE'], ['88000000', 'SC', 'S'], ['49000000', 'SE', 'NE'], ['99999999', 'RS', 'S'],
    ];
    for (const [zip, state, region] of casos) expect([stateOfZip(zip), regionOfZip(zip)], zip).toEqual([state, region]);
    expect(regionOfZip('00000000')).toBeNull();
    expect(regionOfZip('00999999')).toBeNull();
  });

  it('AC-150: só 8 dígitos, com ou sem traço @spec:AC-150', () => {
    expect(normalizeZip('01310-100')).toBe('01310100');
    expect(normalizeZip(' 01310100 ')).toBe('01310100');
    for (const invalido of ['123', 'ABCDEFGH', '0131-0100', '013101000', '']) expect(normalizeZip(invalido), invalido).toBeNull();
  });
});
