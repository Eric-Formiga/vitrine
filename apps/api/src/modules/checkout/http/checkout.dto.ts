import { z } from 'zod';

import type { OrderStatusView } from '../application/order-status.use-case.js';
import type { StartedCheckout } from '../application/start-checkout.use-case.js';

// Formatos das rotas do checkout. Cada schema com .meta({ id }) vira um componente do contrato
// OpenAPI e um tipo do @vitrine/api-client (ADR-0008).

export const startCheckoutSchema = z
  .object({
    addressId: z.uuid('Escolha o endereço de entrega.').describe('Um endereço da própria pessoa (/v1/me/addresses).'),
  })
  .strict()
  .meta({ id: 'StartCheckout' });

export type StartCheckoutBody = z.output<typeof startCheckoutSchema>;

export const startedCheckoutSchema = z
  .object({
    orderId: z.uuid(),
    number: z.string().describe('O número legível do pedido, ex.: VT-000123.'),
    checkoutUrl: z.url().describe('A página de pagamento do Asaas (Pix ou cartão): para onde levar a pessoa.'),
    expiresAt: z.iso.datetime().describe('Quando a reserva do estoque vence (15 minutos).'),
  })
  .meta({ id: 'StartedCheckout' });

export type StartedCheckoutResponse = z.output<typeof startedCheckoutSchema>;

export function toStartedCheckoutResponse(started: StartedCheckout): StartedCheckoutResponse {
  return {
    orderId: started.orderId,
    number: started.number,
    checkoutUrl: started.checkoutUrl,
    expiresAt: started.expiresAt.toISOString(),
  };
}

export const orderStatusSchema = z
  .object({
    orderId: z.uuid(),
    number: z.string().describe('O número legível do pedido, ex.: VT-000123.'),
    status: z
      .enum(['PENDING_PAYMENT', 'PAID', 'PAYMENT_FAILED', 'EXPIRED', 'COMPLETED', 'CANCELED'])
      .describe('PENDING_PAYMENT aguardando; PAID pago; PAYMENT_FAILED o pagamento não saiu; EXPIRED a reserva venceu sem pagamento. COMPLETED e CANCELED vêm depois de pago.'),
    expiresAt: z.iso.datetime().describe('Quando a reserva do estoque vence.'),
    checkoutUrl: z.url().nullable().describe('A página de pagamento, só enquanto ela vale (aguardando o pagamento e dentro da reserva); senão, nulo.'),
    paidAt: z.iso.datetime().nullable().describe('Quando o pagamento foi confirmado; nulo antes disso.'),
    totalCents: z.number().int().describe('O total do pedido (itens + fretes), em centavos.'),
    stores: z
      .array(
        z.object({
          storeName: z.string(),
          items: z.array(
            z.object({
              title: z.string(),
              variantLabel: z.string().describe('Ex.: "M / Preto".'),
              imageUrl: z.url().nullable(),
              quantity: z.number().int(),
              unitPriceCents: z.number().int(),
              totalCents: z.number().int(),
            }),
          ),
          subtotalCents: z.number().int(),
          shippingCents: z.number().int(),
          shipDeadlineAt: z.iso.datetime().nullable().describe('Até quando a loja despacha (3 dias úteis depois do pagamento).'),
        }),
      )
      .nullable()
      .describe('O que foi comprado de cada loja, com o frete e o prazo de envio. Só depois de pago; antes, nulo.'),
  })
  .meta({ id: 'OrderStatus' });

export type OrderStatusResponse = z.output<typeof orderStatusSchema>;

export function toOrderStatusResponse(view: OrderStatusView): OrderStatusResponse {
  return {
    orderId: view.orderId,
    number: view.number,
    status: view.status,
    expiresAt: view.expiresAt.toISOString(),
    checkoutUrl: view.checkoutUrl,
    paidAt: view.paidAt?.toISOString() ?? null,
    totalCents: view.totalCents,
    stores:
      view.stores?.map((store) => ({ ...store, shipDeadlineAt: store.shipDeadlineAt?.toISOString() ?? null })) ?? null,
  };
}
