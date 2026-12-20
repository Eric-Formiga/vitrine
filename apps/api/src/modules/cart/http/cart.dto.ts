import { z } from 'zod';

import { MAX_QUANTITY } from '../domain/cart.js';
import type { AddItemResult } from '../application/add-item.use-case.js';
import type { CartItem } from '../domain/cart.js';

// Formatos das rotas do carrinho (feature carrinho). A saída é montada campo a campo.

const quantity = z
  .number({ error: 'Informe a quantidade.' })
  .int('A quantidade é um número inteiro.')
  .min(1, 'A quantidade mínima é 1.')
  .max(MAX_QUANTITY, `No máximo ${MAX_QUANTITY} unidades por item.`);

export const addCartItemSchema = z
  .object({ variantId: z.uuid('Escolha uma variante.'), quantity })
  .strict()
  .meta({ id: 'AddCartItem' });

export const changeCartItemSchema = z.object({ quantity }).strict().meta({ id: 'ChangeCartItem' });

export type AddCartItemBody = z.output<typeof addCartItemSchema>;
export type ChangeCartItemBody = z.output<typeof changeCartItemSchema>;

export const cartItemRefSchema = z
  .object({ id: z.uuid(), variantId: z.uuid(), quantity: z.int() })
  .meta({ id: 'CartItemRef' });

export const addCartItemResultSchema = z
  .object({
    item: cartItemRefSchema,
    itemCount: z.int().describe('Quantos itens diferentes o carrinho tem agora.'),
    cartToken: z
      .string()
      .optional()
      .describe('Só quando um carrinho de visitante acabou de ser criado: guarde e mande em X-Cart-Token. Não volta a ser enviado.'),
  })
  .meta({ id: 'AddCartItemResult' });

export type CartItemRef = z.output<typeof cartItemRefSchema>;
export type AddCartItemResponse = z.output<typeof addCartItemResultSchema>;

export function toCartItemRef({ id, variantId, quantity: qty }: CartItem): CartItemRef {
  return { id, variantId, quantity: qty };
}

export function toAddCartItemResponse({ item, itemCount, cartToken }: AddItemResult): AddCartItemResponse {
  return cartToken ? { item: toCartItemRef(item), itemCount, cartToken } : { item: toCartItemRef(item), itemCount };
}
