import type { Address, AddressChanges, AddressData } from '../domain/address.js';

/**
 * As escritas de UMA pessoa, numa transação em que ela fica travada: duas escritas dela ao
 * mesmo tempo (dois cadastros, duas trocas de principal) esperam uma pela outra. Tudo aqui já
 * é só da pessoa da transação: o endereço de outra nunca aparece.
 */
export interface AddressSession {
  count(): Promise<number>;
  find(id: string): Promise<Address | null>;
  /** O principal na frente, depois do mais novo para o mais antigo. */
  list(): Promise<Address[]>;
  /** Cria sem ser principal. */
  create(data: AddressData): Promise<Address>;
  update(id: string, changes: AddressChanges): Promise<void>;
  /** Marca como principal e desmarca o que era (nesta ordem: o banco aceita um principal só). */
  makeDefault(id: string): Promise<void>;
  remove(id: string): Promise<void>;
}

// Porta: os casos de uso dependem disto, não do Prisma.
export interface AddressRepository {
  /** O principal na frente, depois do mais novo para o mais antigo. */
  list(userId: string): Promise<Address[]>;
  /** O endereço, se for da pessoa. */
  find(userId: string, id: string): Promise<Address | null>;
  write<T>(userId: string, work: (session: AddressSession) => Promise<T>): Promise<T>;
}

export const ADDRESS_REPOSITORY = Symbol('ADDRESS_REPOSITORY');
