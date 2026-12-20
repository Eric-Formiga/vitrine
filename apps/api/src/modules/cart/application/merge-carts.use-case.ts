import { Inject, Injectable } from '@nestjs/common';

import { hashCartToken, isCartTokenFormat } from '../domain/cart-token.js';
import { CART_REPOSITORY, type CartRepository, SELLER_OF_USER, type SellerOfUser } from './cart.repository.js';

// AC-146 e AC-147: ao entrar, o carrinho do visitante se junta ao da conta, uma vez. Token
// ausente, fora do formato ou já usado: nada muda.
@Injectable()
export class MergeCartsUseCase {
  constructor(
    @Inject(CART_REPOSITORY) private readonly carts: CartRepository,
    @Inject(SELLER_OF_USER) private readonly sellers: SellerOfUser,
  ) {}

  async execute(userId: string, guestToken: string | null): Promise<void> {
    if (!guestToken || !isCartTokenFormat(guestToken)) return;
    // RN-16 de novo na junção (sugestão da revisão da T-038): o vendedor não leva a própria loja.
    await this.carts.merge(userId, hashCartToken(guestToken), await this.sellers.sellerIdOf(userId));
  }
}
