import { Inject, Injectable } from '@nestjs/common';

import { AddressNotFoundError } from '../domain/address-errors.js';
import { type Address, type AddressChanges, normalizeComplement } from '../domain/address.js';
import { ADDRESS_REPOSITORY, type AddressRepository } from './address.repository.js';

export type AddressUpdate = AddressChanges & { isDefault?: boolean | undefined };

// AC-151: edita só o que veio. `isDefault: true` troca o principal; `isDefault: false` no que já
// é o principal não faz nada: a pessoa sempre tem um principal, e a troca se faz marcando outro.
@Injectable()
export class UpdateAddressUseCase {
  constructor(@Inject(ADDRESS_REPOSITORY) private readonly addresses: AddressRepository) {}

  execute(userId: string, id: string, { isDefault, ...changes }: AddressUpdate): Promise<Address> {
    return this.addresses.write(userId, async (session) => {
      const current = await session.find(id);
      if (!current) throw new AddressNotFoundError();
      // Complemento vazio apaga; sem a chave, não muda.
      const fields = 'complement' in changes ? { ...changes, complement: normalizeComplement(changes.complement) } : changes;
      if (Object.keys(fields).length > 0) await session.update(id, fields);
      if (isDefault === true && !current.isDefault) await session.makeDefault(id);
      return (await session.find(id))!;
    });
  }
}
