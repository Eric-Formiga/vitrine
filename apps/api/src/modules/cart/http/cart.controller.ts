import { Controller, Delete, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import { OptionalAuth } from '../../../shared/auth/public.decorator.js';
import { ApiProblems, ApiZodResponse } from '../../../shared/openapi/openapi.js';
import { IdParam } from '../../../shared/validation/id-param.pipe.js';
import { ZodBody } from '../../../shared/validation/zod-validation.js';
import { AddItemUseCase } from '../application/add-item.use-case.js';
import { ChangeItemUseCase } from '../application/change-item.use-case.js';
import type { CartOwner } from '../domain/cart.js';
import {
  type AddCartItemBody,
  type AddCartItemResponse,
  addCartItemResultSchema,
  addCartItemSchema,
  type CartItemRef,
  cartItemRefSchema,
  type ChangeCartItemBody,
  changeCartItemSchema,
  toAddCartItemResponse,
  toCartItemRef,
} from './cart.dto.js';
import { CART_TOKEN_HEADER, CurrentCartOwner } from './cart-owner.decorator.js';

const CART_TOKEN = {
  name: CART_TOKEN_HEADER,
  required: false,
  description: 'Token do carrinho de visitante (sem login). Com login, vale o carrinho da conta.',
};

// /v1/cart — o carrinho, com ou sem login (ASM-049). Sem login, o do token X-Cart-Token.
@Controller('cart')
@OptionalAuth()
@ApiTags('carrinho')
@ApiHeader(CART_TOKEN)
export class CartController {
  constructor(
    private readonly addItem: AddItemUseCase,
    private readonly changeItem: ChangeItemUseCase,
  ) {}

  @Post('items')
  @ApiOperation({
    summary: 'Adicionar ao carrinho',
    description:
      'Soma a mesma variante. De 1 a 10 por item, no máximo o disponível (422 OUT_OF_STOCK), até 50 itens (422 CART_FULL). ' +
      'Variante fora de venda: 422 VARIANT_UNAVAILABLE; da própria loja: 422 OWN_PRODUCT. Sem carrinho, cria e devolve o cartToken.',
  })
  @ApiZodResponse(201, addCartItemResultSchema)
  @ApiProblems(400, 401, 422)
  async add(@CurrentCartOwner() owner: CartOwner, @ZodBody(addCartItemSchema) body: AddCartItemBody): Promise<AddCartItemResponse> {
    return toAddCartItemResponse(await this.addItem.execute(owner, body.variantId, body.quantity));
  }

  @Patch('items/:id')
  @ApiOperation({ summary: 'Mudar a quantidade', description: 'Mesmas regras de quantidade. Item de outro carrinho: 404 CART_ITEM_NOT_FOUND.' })
  @ApiZodResponse(200, cartItemRefSchema)
  @ApiProblems(400, 401, 404, 422)
  async change(
    @CurrentCartOwner() owner: CartOwner,
    @IdParam() id: string,
    @ZodBody(changeCartItemSchema) body: ChangeCartItemBody,
  ): Promise<CartItemRef> {
    return toCartItemRef(await this.changeItem.setQuantity(owner, id, body.quantity));
  }

  @Delete('items/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Tirar do carrinho', description: 'Item de outro carrinho: 404 CART_ITEM_NOT_FOUND.' })
  @ApiProblems(401, 404)
  async remove(@CurrentCartOwner() owner: CartOwner, @IdParam() id: string): Promise<void> {
    await this.changeItem.remove(owner, id);
  }
}
