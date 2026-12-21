import { Controller, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { ApiProblems, ApiZodResponse, SECURITY_SCHEME } from '../../../shared/openapi/openapi.js';
import { ZodBody } from '../../../shared/validation/zod-validation.js';
import { CurrentUser, type CurrentUserData } from '../../identity/http/current-user.decorator.js';
import { StartCheckoutUseCase } from '../application/start-checkout.use-case.js';
import {
  type StartCheckoutBody,
  startCheckoutSchema,
  type StartedCheckoutResponse,
  startedCheckoutSchema,
  toStartedCheckoutResponse,
} from './checkout.dto.js';

// /v1/checkout — o comprador logado transforma o carrinho num pedido e vai pagar no Asaas.
@Controller('checkout')
@ApiTags('checkout')
@ApiBearerAuth(SECURITY_SCHEME)
export class CheckoutController {
  constructor(private readonly startCheckout: StartCheckoutUseCase) {}

  @Post()
  @ApiOperation({
    summary: 'Iniciar o pagamento',
    description:
      'Confere o carrinho da conta, reserva o estoque por 15 minutos e cria o pedido, com um sub-pedido por loja, ' +
      'preços, frete e endereço congelados. Devolve a página de pagamento do Asaas (Pix e cartão). ' +
      'Recusas: 422 CART_EMPTY, OWN_PRODUCT (item da própria loja) e SHIPPING_UNAVAILABLE (loja sem frete para o CEP); ' +
      '409 PRICE_CHANGED, OUT_OF_STOCK e ITEM_UNAVAILABLE, com os itens afetados; 404 ADDRESS_NOT_FOUND. ' +
      'Em nenhuma recusa o pedido nasce ou o estoque é reservado.',
  })
  @ApiZodResponse(201, startedCheckoutSchema, 'Pedido criado, aguardando o pagamento')
  @ApiProblems(400, 401, 404, 409, 422)
  async start(@CurrentUser() user: CurrentUserData, @ZodBody(startCheckoutSchema) body: StartCheckoutBody): Promise<StartedCheckoutResponse> {
    return toStartedCheckoutResponse(await this.startCheckout.execute(user.id, body.addressId));
  }
}
