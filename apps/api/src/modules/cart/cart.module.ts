import { Module } from '@nestjs/common';

import { AddItemUseCase } from './application/add-item.use-case.js';
import { CART_REPOSITORY, SELLER_OF_USER } from './application/cart.repository.js';
import { ChangeItemUseCase } from './application/change-item.use-case.js';
import { CleanGuestCartsJob, CleanGuestCartsUseCase } from './application/clean-guest-carts.use-case.js';
import { MergeCartsUseCase } from './application/merge-carts.use-case.js';
import { ReadCartUseCase } from './application/read-cart.use-case.js';
import { CartController } from './http/cart.controller.js';
import { PrismaCartRepository, PrismaSellerOfUser } from './infra/prisma-cart.repository.js';

// Carrinho (feature carrinho, spec 04 H1 a H3): de visitante ou de conta, com as regras de
// quantidade e a regra de "à venda" de shared/storefront.
@Module({
  controllers: [CartController],
  providers: [
    AddItemUseCase,
    ChangeItemUseCase,
    ReadCartUseCase,
    MergeCartsUseCase,
    CleanGuestCartsUseCase,
    CleanGuestCartsJob,
    { provide: CART_REPOSITORY, useClass: PrismaCartRepository },
    { provide: SELLER_OF_USER, useClass: PrismaSellerOfUser },
  ],
})
export class CartModule {}
