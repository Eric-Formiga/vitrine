import { z } from 'zod';

import { MAX_QUANTITY } from '../domain/cart.js';
import type { AddItemResult } from '../application/add-item.use-case.js';
import type { CartItem } from '../domain/cart.js';
import type { CartReading } from '../application/read-cart.use-case.js';
import { normalizeZip, regionOfZip } from '../../../shared/text/zip-region.js';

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

// ── Leitura (AC-143, AC-144) ──────────────────────────────────────────────────

const shippingSchema = z
  .discriminatedUnion('status', [
    z.object({ status: z.literal('ok'), priceCents: z.int(), free: z.boolean(), handlingDays: z.int().describe('Prazo de postagem da loja, em dias úteis.') }),
    z.object({ status: z.literal('unavailable').describe('A loja ainda não configurou o frete: não dá para comprar dela.') }),
  ])
  .nullable()
  .describe('Nulo sem CEP.');

export const cartViewSchema = z
  .object({
    itemCount: z.int(),
    zipCode: z.string().nullable(),
    groups: z.array(
      z.object({
        store: z.object({ slug: z.string(), name: z.string() }),
        items: z.array(
          z.object({
            id: z.uuid(),
            variantId: z.uuid(),
            productSlug: z.string(),
            title: z.string(),
            coverUrl: z.string().nullable(),
            size: z.string(),
            color: z.string(),
            unitPriceCents: z.int(),
            compareAtCents: z.int().nullable(),
            quantity: z.int(),
            totalCents: z.int().describe('Zero quando indisponível.'),
            available: z.boolean().describe('Falso: produto fora de venda ou esgotado; fica fora dos totais.'),
            adjusted: z.boolean().describe('A quantidade foi reduzida ao que há disponível.'),
            priceChanged: z.object({ fromCents: z.int(), toCents: z.int() }).nullable().describe('Aparece uma vez, na leitura que mostra o preço novo.'),
          }),
        ),
        subtotalCents: z.int(),
        shipping: shippingSchema,
      }),
    ),
    subtotalCents: z.int(),
    shippingCents: z.int(),
    discountCents: z.int().describe('Sempre 0 por enquanto (cupons na Fase 4).'),
    totalCents: z.int(),
  })
  .meta({ id: 'CartView' });

export type CartView = z.output<typeof cartViewSchema>;

type PublicUrl = (path: string) => string | null;

/** `?zipCode=`: 8 dígitos (com ou sem traço) de uma faixa conhecida; senão 400 (AC-150). */
export const cartQuerySchema = z.object({
  zipCode: z
    .string()
    .transform((zip, ctx) => {
      const digits = normalizeZip(zip);
      const region = digits ? regionOfZip(digits) : null;
      if (!digits || !region) ctx.addIssue({ code: 'custom', message: 'Informe um CEP válido, com 8 dígitos.' });
      return digits && region ? { zipCode: digits, region } : z.NEVER;
    })
    .optional(),
});

export type CartQuery = z.output<typeof cartQuerySchema>;

export function toCartView({ review, zipCode, shipping }: CartReading, publicUrl: PublicUrl): CartView {
  const quotes = review.groups.map((group) => shipping.get(group.store.id) ?? null);
  const shippingCents = quotes.reduce((sum, quote) => sum + (quote?.status === 'ok' ? quote.priceCents : 0), 0);
  return {
    itemCount: review.itemCount,
    zipCode,
    groups: review.groups.map((group, index) => ({
      store: { slug: group.store.slug, name: group.store.name },
      items: group.items.map((item) => ({
        id: item.itemId,
        variantId: item.variantId,
        productSlug: item.productSlug,
        title: item.title,
        coverUrl: item.coverPath ? publicUrl(item.coverPath) : null,
        size: item.size,
        color: item.color,
        unitPriceCents: item.priceCents,
        compareAtCents: item.compareAtCents,
        quantity: item.quantity,
        totalCents: item.totalCents,
        available: item.available,
        adjusted: item.adjusted,
        priceChanged: item.priceChanged,
      })),
      subtotalCents: group.subtotalCents,
      shipping: quotes[index] ?? null,
    })),
    subtotalCents: review.subtotalCents,
    shippingCents,
    discountCents: 0,
    totalCents: review.subtotalCents + shippingCents,
  };
}
