# ADR-0007 — Busca com Postgres FTS + pg_trgm

**Status:** Aceita · **Data:** 2026-10-19

## Contexto
Busca textual em português (acentos, plurais, erros de digitação) com filtros facetados, num catálogo de milhares de produtos.

## Decisão
Full-text search nativo do Postgres com configuração `portuguese` + `unaccent`, coluna `tsvector` gerada com pesos, índice GIN, e `pg_trgm` como fallback para erros de digitação. Facetas por agregação SQL. Implementado atrás da porta `SearchEngine`.

## Implementação (20/12/2026, feature `busca`, T-033)
O que mudou em relação ao plano acima, e por quê:
- **Coluna mantida por gatilhos, e não gerada.** O texto de busca inclui o nome da categoria e o da loja, que estão em outras tabelas; uma coluna gerada só enxerga a própria linha. Gatilhos refazem `products.search_vector` quando muda o produto, o nome da categoria ou o da loja (ASM-040).
- **Configuração `pt_unaccent`** (português com `unaccent`) e uma função `immutable_unaccent`, porque o `unaccent()` puro não é `IMMUTABLE`.
- **Relevância em faixas:** todas as palavras (20 + `ts_rank_cd`), parte delas (10 +) e título parecido (`word_similarity`, de 0 a 1). Os parecidos só entram quando os que casam de verdade são menos de 5, com corte de 0,4, medido no Postgres (ASM-042).
- **Sem índice de trigramas por enquanto:** o `word_similarity` com `>` não usa o índice, e só roda quando há poucos resultados; com milhares de produtos, vale trocar pelo operador `<%` e criar o índice.
- **Sem a porta `SearchEngine` por enquanto:** a busca está no `StorefrontRepository`, que já é a porta de leitura do visitante. A porta própria entra quando houver um segundo motor (o Meilisearch da v2), para não criar uma abstração com uma implementação só.

## Alternativas
- **Meilisearch/Typesense**: relevância e tolerância a erros superiores, facetas prontas; exige outro serviço e sincronização. Planejado para v2 trocando apenas o adapter.
- **Elasticsearch/OpenSearch**: superdimensionado.
- **`ILIKE`**: sem relevância nem performance.

## Consequências
- (+) Zero infraestrutura extra, consistência imediata com o banco.
- (−) Relevância mais limitada; facetas complexas exigem SQL cuidadoso e índices bem pensados.
