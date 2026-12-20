import { describe, expect, it } from 'vitest';

import { COLOR_FAMILIES, colorFamilyOf } from './color-family.js';

describe('paleta base de cores', () => {
  it('AC-126: são 12 cores fixas, cada uma com nome e amostra @spec:AC-126', () => {
    expect(COLOR_FAMILIES.map((family) => family.value)).toEqual([
      'preto', 'branco', 'cinza', 'bege', 'marrom', 'vermelho', 'rosa', 'laranja', 'amarelo', 'verde', 'azul', 'roxo',
    ]);
    expect(COLOR_FAMILIES.every((family) => /^#[0-9A-F]{6}$/.test(family.hex) && family.label.length > 0)).toBe(true);
    expect(colorFamilyOf('azul')?.label).toBe('Azul');
    expect(colorFamilyOf('fucsia')).toBeUndefined();
  });
});
