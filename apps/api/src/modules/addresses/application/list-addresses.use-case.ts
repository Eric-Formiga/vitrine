import { Inject, Injectable } from '@nestjs/common';

import type { Address } from '../domain/address.js';
import { ADDRESS_REPOSITORY, type AddressRepository } from './address.repository.js';

// AC-151: a lista da pessoa, com o principal na frente.
@Injectable()
export class ListAddressesUseCase {
  constructor(@Inject(ADDRESS_REPOSITORY) private readonly addresses: AddressRepository) {}

  execute(userId: string): Promise<Address[]> {
    return this.addresses.list(userId);
  }
}
