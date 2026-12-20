import { Inject, Injectable } from '@nestjs/common';

import { type Address, type AddressData, assertCanAdd, normalizeComplement, startsAsDefault } from '../domain/address.js';
import { ADDRESS_REPOSITORY, type AddressRepository } from './address.repository.js';

/** O complemento pode faltar; `isDefault` pede para ser o principal. */
export type NewAddressInput = Omit<AddressData, 'complement'> & { complement?: string | null | undefined; isDefault?: boolean | undefined };

// AC-151: o primeiro endereço nasce principal; marcar outro como principal desmarca o anterior,
// na mesma transação. A pessoa fica travada durante a escrita: o limite de 10 vale mesmo com
// dois cadastros ao mesmo tempo.
@Injectable()
export class CreateAddressUseCase {
  constructor(@Inject(ADDRESS_REPOSITORY) private readonly addresses: AddressRepository) {}

  execute(userId: string, { isDefault, complement, ...data }: NewAddressInput): Promise<Address> {
    return this.addresses.write(userId, async (session) => {
      const count = await session.count();
      assertCanAdd(count);
      const created = await session.create({ ...data, complement: normalizeComplement(complement) });
      if (startsAsDefault(count, isDefault)) await session.makeDefault(created.id);
      return (await session.find(created.id))!;
    });
  }
}
