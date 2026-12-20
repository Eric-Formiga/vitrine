// A paleta base do filtro de cor (feature busca, AC-126). A família de cada variante é
// calculada pelo banco a partir do color_hex (função color_family, ASM-041); aqui ficam só os
// nomes e as amostras, para a resposta e para o site.

export const COLOR_FAMILIES = [
  { value: 'preto', label: 'Preto', hex: '#1A1A1A' },
  { value: 'branco', label: 'Branco', hex: '#F7F7F5' },
  { value: 'cinza', label: 'Cinza', hex: '#8A8A8A' },
  { value: 'bege', label: 'Bege', hex: '#D9C3A0' },
  { value: 'marrom', label: 'Marrom', hex: '#7B4A2A' },
  { value: 'vermelho', label: 'Vermelho', hex: '#C62828' },
  { value: 'rosa', label: 'Rosa', hex: '#F06292' },
  { value: 'laranja', label: 'Laranja', hex: '#F57C00' },
  { value: 'amarelo', label: 'Amarelo', hex: '#FBC02D' },
  { value: 'verde', label: 'Verde', hex: '#2E7D32' },
  { value: 'azul', label: 'Azul', hex: '#1565C0' },
  { value: 'roxo', label: 'Roxo', hex: '#6A1B9A' },
] as const;

export type ColorFamily = (typeof COLOR_FAMILIES)[number]['value'];

export const COLOR_FAMILY_VALUES: readonly ColorFamily[] = COLOR_FAMILIES.map((family) => family.value);

export function colorFamilyOf(value: string): (typeof COLOR_FAMILIES)[number] | undefined {
  return COLOR_FAMILIES.find((family) => family.value === value);
}
