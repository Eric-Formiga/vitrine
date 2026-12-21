import { describe, expect, it } from 'vitest';

import { shipDeadline } from './business-days.js';

const brt = (iso: string) => new Date(`${iso}-03:00`);

describe('prazo de envio', () => {
  it('AC-172: 3 dias úteis a partir do dia seguinte, até 23h59 de Brasília @spec:AC-172', () => {
    // Segunda → quinta.
    expect(shipDeadline(brt('2026-12-21T10:30:00'))).toEqual(brt('2026-12-24T23:59:59.999'));
    // Sexta → quarta (pula o fim de semana).
    expect(shipDeadline(brt('2026-12-25T18:00:00'))).toEqual(brt('2026-12-30T23:59:59.999'));
    // Sábado e domingo → quarta.
    expect(shipDeadline(brt('2026-12-26T09:00:00'))).toEqual(brt('2026-12-30T23:59:59.999'));
    // Domingo 23h30 em Brasília já é segunda em UTC: o dia que conta é o de Brasília.
    expect(shipDeadline(brt('2026-12-27T23:30:00'))).toEqual(brt('2026-12-30T23:59:59.999'));
    // Quinta 23h59 → terça.
    expect(shipDeadline(brt('2026-12-24T23:59:00'))).toEqual(brt('2026-12-29T23:59:59.999'));
  });
});
