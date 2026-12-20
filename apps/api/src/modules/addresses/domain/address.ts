// Endereço de entrega da conta (feature carrinho, spec 04): regras puras, sem Nest nem banco
// (ADR-0002).
import { AddressLimitError } from './address-errors.js';

/** No máximo isto por pessoa. */
export const ADDRESS_LIMIT = 10;

export const BRAZILIAN_STATES = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ',
  'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
] as const;
export type BrazilianState = (typeof BRAZILIAN_STATES)[number];

export function isState(value: string): value is BrazilianState {
  return (BRAZILIAN_STATES as readonly string[]).includes(value);
}

export interface Address {
  id: string;
  userId: string;
  /** Como a pessoa chama o endereço: "Casa", "Trabalho". */
  label: string;
  recipientName: string;
  /** Só os 8 dígitos, sem traço. */
  zipCode: string;
  street: string;
  number: string;
  complement: string | null;
  district: string;
  city: string;
  state: BrazilianState;
  isDefault: boolean;
  createdAt: Date;
}

/** O que a pessoa escreve; o resto (id, dono, principal, data) é da Vitrine. */
export type AddressData = Pick<Address, 'label' | 'recipientName' | 'zipCode' | 'street' | 'number' | 'complement' | 'district' | 'city' | 'state'>;

/** Só os campos enviados mudam. */
export type AddressChanges = Partial<AddressData>;

/** O CEP com ou sem traço ("01310100" ou "01310-100"); sem outro formato. Devolve só os 8 dígitos, ou nulo. */
export function normalizeZipCode(value: string): string | null {
  const match = /^(\d{5})-?(\d{3})$/.exec(value.trim());
  return match ? `${match[1]}${match[2]}` : null;
}

/** Complemento vazio é complemento nenhum. */
export function normalizeComplement(value: string | null | undefined): string | null {
  return value || null;
}

/** Quem já tem {@link ADDRESS_LIMIT} endereços não guarda outro. */
export function assertCanAdd(currentCount: number): void {
  if (currentCount >= ADDRESS_LIMIT) throw new AddressLimitError(ADDRESS_LIMIT);
}

/** O primeiro endereço de uma pessoa nasce principal, mesmo sem ela pedir. */
export function startsAsDefault(currentCount: number, requested: boolean | undefined): boolean {
  return currentCount === 0 || requested === true;
}

/** Quem vira principal quando o principal é apagado: o mais recente dos que sobraram (nulo se não sobrou nenhum). */
export function nextDefaultId(remaining: readonly Pick<Address, 'id' | 'createdAt'>[]): string | null {
  // O id é um UUID v7, que cresce com o tempo: desempata datas iguais.
  const [latest] = remaining.toSorted((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
  return latest?.id ?? null;
}
