import { Controller, Get, Header, Headers, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import { ApiProblems, ApiZodResponse, SECURITY_SCHEME } from '../../../shared/openapi/openapi.js';
import { IdParam } from '../../../shared/validation/id-param.pipe.js';
import { ZodBody } from '../../../shared/validation/zod-validation.js';
import { CurrentUser, type CurrentUserData } from '../../identity/http/current-user.decorator.js';
import { OrderStatusUseCase } from '../application/order-status.use-case.js';
import { StartCheckoutUseCase } from '../application/start-checkout.use-case.js';
import { parseIdempotencyKey } from '../domain/idempotency.js';
import {
  type OrderStatusResponse,
  orderStatusSchema,
  type StartCheckoutBody,
  startCheckoutSchema,
  type StartedCheckoutResponse,
  startedCheckoutSchema,
  toOrderStatusResponse,
  toStartedCheckoutResponse,
} from './checkout.dto.js';

// /v1/checkout — o comprador logado transforma o carrinho num pedido e vai pagar no Asaas.
@Controller('checkout')
@ApiTags('checkout')
@ApiBearerAuth(SECURITY_SCHEME)
export class CheckoutController {
  constructor(
    private readonly startCheckout: StartCheckoutUseCase,
    private readonly orderStatus: OrderStatusUseCase,
  ) {}

  @Post()
  @ApiOperation({
    summary: 'Iniciar o pagamento',
    description:
      'Confere o carrinho da conta, reserva o estoque por 15 minutos e cria o pedido, com um sub-pedido por loja, ' +
      'preços, frete e endereço congelados. Devolve a página de pagamento do Asaas (Pix e cartão). ' +
      'Recusas: 422 CART_EMPTY, OWN_PRODUCT (item da própria loja) e SHIPPING_UNAVAILABLE (loja sem frete para o CEP); ' +
      '409 PRICE_CHANGED, OUT_OF_STOCK e ITEM_UNAVAILABLE, com os itens afetados; 404 ADDRESS_NOT_FOUND. ' +
      'Em nenhuma recusa o pedido nasce ou o estoque é reservado. ' +
      'O cabeçalho Idempotency-Key é obrigatório (400 sem ele) e vale por 24 horas, por pessoa: repetir a mesma chave com o ' +
      'mesmo corpo devolve a mesma resposta, sem outro pedido; com outro corpo, 422 IDEMPOTENCY_CONFLICT; com a primeira ' +
      'requisição ainda em andamento, a repetição espera e recebe a mesma resposta (409 REQUEST_IN_PROGRESS se passar de 15 s). ' +
      'Só a resposta de sucesso é guardada: depois de uma recusa a mesma chave pode tentar de novo. ' +
      'Com outra chave, mas o mesmo carrinho (itens, quantidades e preços) e o mesmo endereço, e um pedido ainda aguardando o ' +
      'pagamento dentro dos 15 minutos, a resposta é a desse pedido e dessa página de pagamento, sem reservar de novo.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Um valor único por tentativa de compra (ex.: um UUID), de 1 a 255 caracteres visíveis. Repetir a chave repete a resposta.',
  })
  @ApiZodResponse(201, startedCheckoutSchema, 'Pedido criado (ou o mesmo pedido, numa repetição), aguardando o pagamento')
  @ApiProblems(400, 401, 404, 409, 422, 502)
  async start(
    @CurrentUser() user: CurrentUserData,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @ZodBody(startCheckoutSchema) body: StartCheckoutBody,
  ): Promise<StartedCheckoutResponse> {
    const key = parseIdempotencyKey(idempotencyKey);
    return toStartedCheckoutResponse(await this.startCheckout.execute({ userId: user.id, addressId: body.addressId, key }));
  }

  @Get(':orderId/status')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Situação do pedido',
    description:
      'Para a página de confirmação perguntar a cada 2 segundos. Traz a situação (PENDING_PAYMENT, PAID, PAYMENT_FAILED ou EXPIRED), ' +
      'o número, quando a reserva vence e a página de pagamento enquanto ela vale. Pedido de outra pessoa, ou que não existe: 404 ORDER_NOT_FOUND. Sem cache.',
  })
  @ApiZodResponse(200, orderStatusSchema)
  @ApiProblems(401, 404)
  async status(@CurrentUser() user: CurrentUserData, @IdParam('orderId') orderId: string): Promise<OrderStatusResponse> {
    return toOrderStatusResponse(await this.orderStatus.execute(user.id, orderId));
  }
}
