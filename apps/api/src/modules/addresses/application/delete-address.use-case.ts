import { Inject, Injectable } from '@nestjs/common';

import { AddressNotFoundError } from '../domain/address-errors.js';
import { nextDefaultId } from '../domain/address.js';
import { ADDRESS_REPOSITORY, type AddressRepository } from './address.repository.js';

// AC-152: apagar o principal promove o mais recente dos que sobraram, na mesma transação.
@Injectable()
export class DeleteAddressUseCase {
  constructor(@Inject(ADDRESS_REPOSITORY) private readonly addresses: AddressRepository) {}

  execute(userId: string, id: string): Promise<void> {
    return this.addresses.write(userId, async (session) => {
      const current = await session.find(id);
      if (!current) throw new AddressNotFoundError();
      await session.remove(id);
      if (!current.isDefault) return;
      const next = nextDefaultId(await session.list());
      if (next) await session.makeDefault(next);
    });
  }
}
