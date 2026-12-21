import { describe, expect, it } from 'vitest';

import { RequestValidationError } from '../../../shared/errors/domain-error.js';
import {
  IDEMPOTENCY_POLL_MS,
  IDEMPOTENCY_STALE_MS,
  IDEMPOTENCY_TTL_MS,
  IDEMPOTENCY_WAIT_MS,
  parseIdempotencyKey,
  requestHashOf,
} from './idempotency.js';
import { fingerprintOf, type ShippingAddressSnapshot } from './order.js';

describe('Idempotency-Key', () => {
  it('AC-162: aceita de 1 a 255 caracteres visíveis, como veio @spec:AC-162', () => {
    expect(parseIdempotencyKey('abc')).toBe('abc');
    expect(parseIdempotencyKey('0199ffff-ffff-7fff-8fff-ffffffffffff')).toBe('0199ffff-ffff-7fff-8fff-ffffffffffff');
    expect(parseIdempotencyKey('x')).toBe('x');
    expect(parseIdempotencyKey('k'.repeat(255))).toHaveLength(255);
  });

  it('AC-162: sem a chave, ou com formato errado, é 400 no campo Idempotency-Key @spec:AC-162', () => {
    for (const raw of [undefined, '', 'k'.repeat(256), 'com espaço', 'a, b', 'tab\t', 'çhave']) {
      expect(() => parseIdempotencyKey(raw), String(raw)).toThrow(RequestValidationError);
    }
    try {
      parseIdempotencyKey(undefined);
    } catch (error) {
      expect((error as RequestValidationError).errors[0]!.field).toBe('Idempotency-Key');
    }
  });

  it('AC-162: o corpo vira um SHA-256 estável, sem diferença de maiúsculas no UUID @spec:AC-162', () => {
    const a = requestHashOf({ addressId: '0199ffff-ffff-7fff-8fff-ffffffffffff' });
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(requestHashOf({ addressId: '0199FFFF-FFFF-7FFF-8FFF-FFFFFFFFFFFF' })).toBe(a);
    expect(requestHashOf({ addressId: '0199ffff-ffff-7fff-8fff-fffffffffffe' })).not.toBe(a);
  });

  it('AC-162: a chave vale 24 horas e uma chave abandonada é retomada depois da espera da repetição @spec:AC-162', () => {
    expect(IDEMPOTENCY_TTL_MS).toBe(24 * 60 * 60 * 1000);
    expect(IDEMPOTENCY_STALE_MS).toBeGreaterThan(IDEMPOTENCY_WAIT_MS);
    expect(IDEMPOTENCY_POLL_MS).toBeLessThan(IDEMPOTENCY_WAIT_MS);
  });
});

describe('impressão do pedido', () => {
  const address: ShippingAddressSnapshot = {
    recipientName: 'Dani Souza', zipCode: '01310100', street: 'Avenida Paulista', number: '1000',
    complement: 'Apto 12', district: 'Bela Vista', city: 'São Paulo', state: 'SP',
  };
  const items = [
    { variantId: 'a', quantity: 2, unitPriceCents: 10_000 },
    { variantId: 'b', quantity: 1, unitPriceCents: 5_000 },
  ];
  const base = fingerprintOf(items, address);

  it('AC-163: SHA-256, igual em qualquer ordem dos itens @spec:AC-163', () => {
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprintOf([...items].reverse(), address)).toBe(base);
  });

  it('AC-163: muda com a variante, a quantidade ou o preço de qualquer item @spec:AC-163', () => {
    expect(fingerprintOf([{ ...items[0]!, variantId: 'c' }, items[1]!], address)).not.toBe(base);
    expect(fingerprintOf([{ ...items[0]!, quantity: 3 }, items[1]!], address)).not.toBe(base);
    expect(fingerprintOf([{ ...items[0]!, unitPriceCents: 9_999 }, items[1]!], address)).not.toBe(base);
    expect(fingerprintOf([items[0]!], address)).not.toBe(base);
    expect(fingerprintOf([...items, { variantId: 'd', quantity: 1, unitPriceCents: 1 }], address)).not.toBe(base);
  });

  it('AC-163: muda com qualquer campo do endereço; complemento vazio e nulo são o mesmo @spec:AC-163', () => {
    const changes: Partial<ShippingAddressSnapshot>[] = [
      { recipientName: 'Outra' }, { zipCode: '01310101' }, { street: 'Rua B' }, { number: '1001' },
      { complement: 'Apto 13' }, { district: 'Centro' }, { city: 'Santos' }, { state: 'RJ' },
    ];
    for (const change of changes) expect(fingerprintOf(items, { ...address, ...change }), JSON.stringify(change)).not.toBe(base);
    expect(fingerprintOf(items, { ...address, complement: null })).toBe(fingerprintOf(items, { ...address, complement: '' }));
  });
});
