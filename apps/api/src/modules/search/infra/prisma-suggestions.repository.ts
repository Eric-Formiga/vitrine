import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import type { CategorySuggestion, ProductSuggestion, SuggestionsRepository } from '../application/suggestions.repository.js';
import { phraseOf, prefixQuery, type SuggestionTerm } from '../domain/suggestion-term.js';

interface ProductRow {
  id: string;
  slug: string;
  title: string;
  store_slug: string;
  store_name: string;
  cover_path: string | null;
  min_price_cents: number;
  compare_at_cents: number | null;
}

// O termo entra sempre como parâmetro ($1, $2...), nunca no texto da consulta; e, antes disso,
// o domínio o reduz a palavras de letras e números (parseSuggestionTerm).
@Injectable()
export class PrismaSuggestionsRepository implements SuggestionsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async products(term: SuggestionTerm, limit: number): Promise<ProductSuggestion[]> {
    // A mesma regra de "à venda" da listagem: produto ativo, loja aprovada e alguma variante com estoque livre.
    const rows = await this.prisma.$queryRaw<ProductRow[]>`
      SELECT p.id, p.slug, p.title, p.min_price_cents,
             s.slug AS store_slug, s.store_name, cover.path AS cover_path, cheapest.compare_at_cents
      FROM products p
      JOIN sellers s ON s.id = p.seller_id
      CROSS JOIN (SELECT to_tsquery('pt_unaccent', ${prefixQuery(term)}) AS ts) q
      LEFT JOIN LATERAL (
        SELECT v.compare_at_cents FROM product_variants v
        WHERE v.product_id = p.id AND v.archived_at IS NULL
        ORDER BY v.price_cents, v.compare_at_cents DESC NULLS LAST
        LIMIT 1
      ) cheapest ON true
      LEFT JOIN product_images cover ON cover.product_id = p.id AND cover.position = 0
      WHERE p.status = 'ACTIVE' AND s.status = 'APPROVED'
        AND p.search_vector @@ q.ts
        AND EXISTS (
          SELECT 1 FROM product_variants v
          WHERE v.product_id = p.id AND v.archived_at IS NULL AND v.stock > v.reserved
        )
      ORDER BY ts_rank_cd(p.search_vector, q.ts, 32) DESC, p.id DESC
      LIMIT ${limit}`;
    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      title: row.title,
      store: { slug: row.store_slug, name: row.store_name },
      coverPath: row.cover_path,
      priceCents: row.min_price_cents,
      compareAtCents: row.compare_at_cents,
    }));
  }

  categories(term: SuggestionTerm, limit: number): Promise<CategorySuggestion[]> {
    // Sem acento nem maiúscula dos dois lados. A frase só tem letras, números e espaços, então
    // não há "%" nem "_" para o LIKE. Quem começa pelo termo vem antes de quem só tem uma palavra assim,
    // e a ordem é pelo nome sem acento e em minúsculas: ordenar por `c.name` dependeria da collation do banco.
    return this.prisma.$queryRaw<CategorySuggestion[]>`
      WITH t AS (SELECT immutable_unaccent(lower(${phraseOf(term)})) AS phrase)
      SELECT c.name, c.slug
      FROM categories c CROSS JOIN t
      WHERE c.archived_at IS NULL
        AND (immutable_unaccent(lower(c.name)) LIKE t.phrase || '%'
             OR immutable_unaccent(lower(c.name)) LIKE '% ' || t.phrase || '%')
      ORDER BY (immutable_unaccent(lower(c.name)) LIKE t.phrase || '%') DESC, immutable_unaccent(lower(c.name)), c.id
      LIMIT ${limit}`;
  }
}
