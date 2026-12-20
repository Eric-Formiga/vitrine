import { Module } from '@nestjs/common';

import { ADDRESS_REPOSITORY } from './application/address.repository.js';
import { CreateAddressUseCase } from './application/create-address.use-case.js';
import { DeleteAddressUseCase } from './application/delete-address.use-case.js';
import { GetAddressUseCase } from './application/get-address.use-case.js';
import { ListAddressesUseCase } from './application/list-addresses.use-case.js';
import { UpdateAddressUseCase } from './application/update-address.use-case.js';
import { AddressesController } from './http/addresses.controller.js';
import { PrismaAddressRepository } from './infra/prisma-address.repository.js';

// Endereços de entrega da conta (feature carrinho, spec 04): até 10 por pessoa, um principal.
// O frete e o checkout (Fase 2) leem daqui o endereço escolhido.
@Module({
  controllers: [AddressesController],
  providers: [
    ListAddressesUseCase,
    GetAddressUseCase,
    CreateAddressUseCase,
    UpdateAddressUseCase,
    DeleteAddressUseCase,
    { provide: ADDRESS_REPOSITORY, useClass: PrismaAddressRepository },
  ],
})
export class AddressesModule {}
