import { z } from 'zod';

import type { Suggestions } from '../application/suggest.use-case.js';

// Formato da rota pública de sugestões (feature busca). A saída é montada campo a campo.

/** Até 100 caracteres, como a busca por texto (AC-124). */
export const SUGGESTION_TEXT_MAX = 100;

// O Postgres recusa o caractere nulo num texto (erro 22021, que viraria 500): caractere de
// controle no que o visitante digita é 400, como na busca por texto.
const isControl = (char: string) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f;

export const suggestionsQuerySchema = z.object({
  q: z
    .string()
    .refine((value) => ![...value].some(isControl), 'Caractere inválido.')
    .trim()
    .max(SUGGESTION_TEXT_MAX, `Use no máximo ${SUGGESTION_TEXT_MAX} caracteres.`)
    .default(''),
});

export type SuggestionsQuery = z.output<typeof suggestionsQuerySchema>;

export const productSuggestionSchema = z
  .object({
    id: z.uuid(),
    slug: z.string().describe('Único dentro da loja.'),
    title: z.string(),
    store: z.object({ slug: z.string(), name: z.string() }),
    coverUrl: z.string().nullable().describe('Nulo sem foto.'),
    priceCents: z.int().describe('Preço da variante mais barata, em centavos.'),
    compareAtCents: z.int().nullable().describe('Preço "de" da variante mais barata; nulo fora de promoção.'),
    href: z.string().describe('Endereço da página do produto no site: /loja/{loja}/{produto}.'),
  })
  .meta({ id: 'ProductSuggestion' });

export const categorySuggestionSchema = z
  .object({
    name: z.string(),
    slug: z.string(),
    href: z.string().describe('Endereço da categoria no site: /c/{slug}.'),
  })
  .meta({ id: 'CategorySuggestion' });

export const suggestionsSchema = z
  .object({
    products: z.array(productSuggestionSchema).describe('Até 6, os mais relevantes primeiro.'),
    categories: z.array(categorySuggestionSchema).describe('Até 3.'),
  })
  .meta({ id: 'SearchSuggestions' });

export type SuggestionsResponse = z.output<typeof suggestionsSchema>;

export function toSuggestionsResponse({ products, categories }: Suggestions, publicUrl: (path: string) => string | null): SuggestionsResponse {
  return {
    products: products.map((product) => ({
      id: product.id,
      slug: product.slug,
      title: product.title,
      store: { slug: product.store.slug, name: product.store.name },
      coverUrl: product.coverPath ? publicUrl(product.coverPath) : null,
      priceCents: product.priceCents,
      compareAtCents: product.compareAtCents,
      href: `/loja/${product.store.slug}/${product.slug}`,
    })),
    categories: categories.map((category) => ({ name: category.name, slug: category.slug, href: `/c/${category.slug}` })),
  };
}
