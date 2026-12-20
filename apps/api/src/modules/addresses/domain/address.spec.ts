import { describe, expect, it } from 'vitest';

import { AddressLimitError } from './address-errors.js';
import { ADDRESS_LIMIT, assertCanAdd, BRAZILIAN_STATES, isState, nextDefaultId, normalizeComplement, normalizeZipCode, startsAsDefault } from './address.js';

describe('endereço', () => {
  it('o CEP vale com 8 dígitos, com ou sem traço, e sai sem traço', () => {
    expect(normalizeZipCode('01310100')).toBe('01310100');
    expect(normalizeZipCode('01310-100')).toBe('01310100');
    expect(normalizeZipCode(' 01310-100 ')).toBe('01310100');
    for (const invalido of ['', '1310100', '013101000', '0131-0100', '01310 100', 'abcdefgh', '0131010a', '01310--100', '-01310100']) {
      expect(normalizeZipCode(invalido), invalido).toBeNull();
    }
  });

  it('as 27 UFs existem, em maiúsculas', () => {
    expect(BRAZILIAN_STATES).toHaveLength(27);
    expect(new Set(BRAZILIAN_STATES).size).toBe(27);
    expect(isState('SP')).toBe(true);
    for (const invalida of ['sp', 'XX', 'S', 'SPP', '', 'BR', 'EX']) expect(isState(invalida), invalida).toBe(false);
  });

  it('complemento vazio, nulo ou ausente é complemento nenhum', () => {
    expect(normalizeComplement('')).toBeNull();
    expect(normalizeComplement(null)).toBeNull();
    expect(normalizeComplement(undefined)).toBeNull();
    expect(normalizeComplement('Apto 12')).toBe('Apto 12');
  });

  it('o limite é de 10 endereços por pessoa', () => {
    expect(ADDRESS_LIMIT).toBe(10);
    expect(() => assertCanAdd(0)).not.toThrow();
    expect(() => assertCanAdd(9)).not.toThrow();
    expect(() => assertCanAdd(10)).toThrow(AddressLimitError);
    expect(() => assertCanAdd(11)).toThrow(AddressLimitError);
  });

  it('o primeiro endereço nasce principal; os outros, só se a pessoa pedir', () => {
    expect(startsAsDefault(0, undefined)).toBe(true);
    expect(startsAsDefault(0, false)).toBe(true);
    expect(startsAsDefault(3, undefined)).toBe(false);
    expect(startsAsDefault(3, false)).toBe(false);
    expect(startsAsDefault(3, true)).toBe(true);
  });

  it('apagado o principal, o mais recente dos que sobraram vira principal', () => {
    const dia = (n: number) => new Date(Date.UTC(2026, 11, n));
    expect(nextDefaultId([])).toBeNull();
    expect(nextDefaultId([{ id: 'a', createdAt: dia(1) }])).toBe('a');
    expect(
      nextDefaultId([
        { id: 'a', createdAt: dia(3) },
        { id: 'b', createdAt: dia(9) },
        { id: 'c', createdAt: dia(5) },
      ]),
    ).toBe('b');
    // Mesma data: o id maior (UUID v7, mais novo) ganha, qualquer que seja a ordem da lista.
    expect(nextDefaultId([{ id: 'a', createdAt: dia(3) }, { id: 'b', createdAt: dia(3) }])).toBe('b');
    expect(nextDefaultId([{ id: 'b', createdAt: dia(3) }, { id: 'a', createdAt: dia(3) }])).toBe('b');
  });
});
