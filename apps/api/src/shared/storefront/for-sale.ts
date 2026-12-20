import { Prisma } from '../../generated/prisma/client.js';

// A regra de "à venda", num lugar só: a listagem e a página do produto (catalog) e as
// sugestões da busca (search) leem os mesmos fragmentos. Mudou a regra, muda aqui.
//
//   Visível:    produto ACTIVE de loja APPROVED.
//   Disponível: variante ativa (não arquivada) com estoque maior que o reservado.
//
// Os fragmentos SQL usam os apelidos de sempre: `p` (products), `s` (sellers) e
// `v` (product_variants). Nenhum recebe valor de fora: não há o que escapar.

/** Produto visível, para consultas com `p` e `s`. */
export const VISIBLE_PRODUCT = Prisma.sql`p.status = 'ACTIVE' AND s.status = 'APPROVED'`;

/** O mesmo "visível", para o cliente do Prisma (`where` de products). */
export const VISIBLE_PRODUCT_WHERE = { status: 'ACTIVE', seller: { status: 'APPROVED' } } as const;

/** Variante `v` do produto `p`, ainda na grade. */
export const ACTIVE_VARIANT = Prisma.sql`v.product_id = p.id AND v.archived_at IS NULL`;

/** Variante `v` com estoque livre. */
export const AVAILABLE_VARIANT = Prisma.sql`v.stock > v.reserved`;

/** O produto `p` tem alguma variante disponível (não está esgotado). */
export const HAS_AVAILABLE_VARIANT = Prisma.sql`EXISTS (SELECT 1 FROM product_variants v WHERE ${ACTIVE_VARIANT} AND ${AVAILABLE_VARIANT})`;

/** O preço "de" da variante ativa mais barata do produto `p` (`cheapest.compare_at_cents`). */
export const CHEAPEST_VARIANT = Prisma.sql`LEFT JOIN LATERAL (
        SELECT v.compare_at_cents FROM product_variants v
        WHERE ${ACTIVE_VARIANT}
        ORDER BY v.price_cents, v.compare_at_cents DESC NULLS LAST
        LIMIT 1
      ) cheapest ON true`;
