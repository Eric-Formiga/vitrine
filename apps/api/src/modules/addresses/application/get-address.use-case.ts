import { Inject, Injectable } from '@nestjs/common';

import { AddressNotFoundError } from '../domain/address-errors.js';
import type { Address } from '../domain/address.js';
import { ADDRESS_REPOSITORY, type AddressRepository } from './address.repository.js';

// AC-152: o endereço de outra pessoa é como se não existisse.
@Injectable()
export class GetAddressUseCase {
  constructor(@Inject(ADDRESS_REPOSITORY) private readonly addresses: AddressRepository) {}

  async execute(userId: string, id: string): Promise<Address> {
    const address = await this.addresses.find(userId, id);
    if (!address) throw new AddressNotFoundError();
    return address;
  }
}
