import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

import type { CurrentUserData } from '../../identity/http/current-user.decorator.js';
import type { CartOwner } from '../domain/cart.js';

/** Cabeçalho com o token do carrinho de visitante, repassado pelo servidor do site (ASM-045). */
export const CART_TOKEN_HEADER = 'x-cart-token';

/** De quem é o carrinho nesta requisição: da pessoa logada, ou do visitante pelo token (ASM-049). */
export const CurrentCartOwner = createParamDecorator((_data: unknown, context: ExecutionContext): CartOwner => {
  const req = context.switchToHttp().getRequest<Request & { user?: CurrentUserData }>();
  if (req.user) return { kind: 'user', userId: req.user.id };
  const token = req.header(CART_TOKEN_HEADER);
  return { kind: 'guest', token: typeof token === 'string' && token.length > 0 ? token : null };
});
