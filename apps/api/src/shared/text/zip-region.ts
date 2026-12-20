// Região do frete pelo CEP (feature carrinho, AC-148): as faixas de CEP de cada estado, dos
// Correios, e a região de cada estado. Sem serviço externo: nada cai, nada custa (decisão Q-024).

export const REGIONS = ['N', 'NE', 'CO', 'SE', 'S'] as const;
export type Region = (typeof REGIONS)[number];

/** Faixas pelos 5 primeiros dígitos do CEP, inclusive nas duas pontas. */
const RANGES: readonly [from: number, to: number, state: string][] = [
  [1000, 19999, 'SP'], [20000, 28999, 'RJ'], [29000, 29999, 'ES'], [30000, 39999, 'MG'],
  [40000, 48999, 'BA'], [49000, 49999, 'SE'], [50000, 56999, 'PE'], [57000, 57999, 'AL'],
  [58000, 58999, 'PB'], [59000, 59999, 'RN'], [60000, 63999, 'CE'], [64000, 64999, 'PI'],
  [65000, 65999, 'MA'], [66000, 68899, 'PA'], [68900, 68999, 'AP'], [69000, 69299, 'AM'],
  [69300, 69399, 'RR'], [69400, 69899, 'AM'], [69900, 69999, 'AC'], [70000, 72799, 'DF'],
  [72800, 72999, 'GO'], [73000, 73699, 'DF'], [73700, 76799, 'GO'], [76800, 76999, 'RO'],
  [77000, 77999, 'TO'], [78000, 78899, 'MT'], [79000, 79999, 'MS'], [80000, 87999, 'PR'],
  [88000, 89999, 'SC'], [90000, 99999, 'RS'],
];

const REGION_OF: Record<string, Region> = {
  AC: 'N', AM: 'N', AP: 'N', PA: 'N', RO: 'N', RR: 'N', TO: 'N',
  AL: 'NE', BA: 'NE', CE: 'NE', MA: 'NE', PB: 'NE', PE: 'NE', PI: 'NE', RN: 'NE', SE: 'NE',
  DF: 'CO', GO: 'CO', MS: 'CO', MT: 'CO',
  ES: 'SE', MG: 'SE', RJ: 'SE', SP: 'SE',
  PR: 'S', RS: 'S', SC: 'S',
};

/** Só os 8 dígitos; nulo se o CEP não tem esse formato (com ou sem traço). */
export function normalizeZip(zip: string): string | null {
  const digits = zip.trim().replace(/^(\d{5})-(\d{3})$/, '$1$2');
  return /^\d{8}$/.test(digits) ? digits : null;
}

/** O estado do CEP; nulo fora de qualquer faixa (ex.: 00000-000). */
export function stateOfZip(zip: string): string | null {
  const prefix = Number(zip.slice(0, 5));
  return RANGES.find(([from, to]) => prefix >= from && prefix <= to)?.[2] ?? null;
}

export function regionOfZip(zip: string): Region | null {
  const state = stateOfZip(zip);
  return state ? REGION_OF[state]! : null;
}
