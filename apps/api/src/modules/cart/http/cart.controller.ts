import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { OptionalAuth, RequiredAuth } from '../../../shared/auth/public.decorator.js';
import { ApiProblems, ApiZodResponse, SECURITY_SCHEME } from '../../../shared/openapi/openapi.js';
import { IdParam } from '../../../shared/validation/id-param.pipe.js';
import { ZodBody, ZodValidationPipe } from '../../../shared/validation/zod-validation.js';
import { STORAGE_GATEWAY, type StorageGateway } from '../../media/application/storage-gateway.port.js';
import { CurrentUser, type CurrentUserData } from '../../identity/http/current-user.decorator.js';
import { AddItemUseCase } from '../application/add-item.use-case.js';
import { ChangeItemUseCase } from '../application/change-item.use-case.js';
import { MergeCartsUseCase } from '../application/merge-carts.use-case.js';
import { ReadCartUseCase } from '../application/read-cart.use-case.js';
import type { CartOwner } from '../domain/cart.js';
import {
  type AddCartItemBody,
  type AddCartItemResponse,
  addCartItemResultSchema,
  addCartItemSchema,
  type CartItemRef,
  cartItemRefSchema,
  type CartQuery,
  cartQuerySchema,
  type CartView,
  cartViewSchema,
  type ChangeCartItemBody,
  changeCartItemSchema,
  toAddCartItemResponse,
  toCartItemRef,
  toCartView,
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
    private readonly readCart: ReadCartUseCase,
    private readonly mergeCarts: MergeCartsUseCase,
    @Inject(STORAGE_GATEWAY) private readonly storage: StorageGateway,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'O carrinho, conferido',
    description:
      'Agrupado por loja, com preço, estoque e situação de agora: priceChanged (uma vez), available e adjusted. ' +
      'Sem carrinho, ou com token desconhecido, o carrinho vazio.',
  })
  @ApiQuery({ name: 'zipCode', required: false, description: 'CEP de destino (8 dígitos, com ou sem traço): calcula o frete de cada loja.' })
  @ApiZodResponse(200, cartViewSchema)
  @ApiProblems(400, 401)
  async get(@CurrentCartOwner() owner: CartOwner, @Query(new ZodValidationPipe(cartQuerySchema)) query: CartQuery): Promise<CartView> {
    return toCartView(await this.readCart.execute(owner, query.zipCode ?? null), (path) => this.storage.publicUrl(path));
  }

  @Post('merge')
  @HttpCode(200)
  @RequiredAuth()
  @ApiBearerAuth(SECURITY_SCHEME)
  @ApiOperation({
    summary: 'Juntar o carrinho do visitante ao da conta',
    description:
      'Exige login. Soma por variante, limitado ao disponível e a 10, sem o que é da loja de quem pede (RN-16), e apaga o do ' +
      'visitante. Token ausente, desconhecido ou já usado: nada muda. Responde o carrinho da conta.',
  })
  @ApiZodResponse(200, cartViewSchema)
  @ApiProblems(401)
  async merge(@CurrentUser() user: CurrentUserData, @Req() req: Request): Promise<CartView> {
    await this.mergeCarts.execute(user.id, req.header(CART_TOKEN_HEADER) ?? null);
    return toCartView(await this.readCart.execute({ kind: 'user', userId: user.id }), (path) => this.storage.publicUrl(path));
  }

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
