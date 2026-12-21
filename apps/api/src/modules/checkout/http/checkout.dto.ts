import { z } from 'zod';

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
