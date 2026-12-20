# Tasks: Busca — texto tolerante, cor e loja, contagens e sugestões

> feature: busca

<!--
  Como ler este arquivo (o formato é verificado por `onp-spec audit`):
  - T-xxx = tarefa (código de rastreio, único no projeto inteiro).
  - Toda tarefa referencia em `Refs:` pelo menos uma história de usuário
    (US-xxx) ou critério de aceite (AC-xxx).
  - Toda tarefa lista os arquivos que cria/altera em `Arquivos:` — capriche:
    é o que decide o que `onp-spec plano` roda em PARALELO (arquivos
    disjuntos) e o que roda em sequência.
  - Campos opcionais por tarefa, usados pelo plano de execução:
    `- Modelo: claude-sonnet-5` e `- Esforço: alto` (baixo|medio|alto|xalto|max).
  - Uma tarefa só pode virar [concluida] quando os critérios de aceite dela
    tiverem prova PASS registrada por `onp-spec verify`.
  Status: pendente | em-andamento | concluida
    (atalho: `onp-spec tarefa <feature> <T-xxx> <status>`)

## T-033 — Busca por texto na API: acentos, pesos, erros de digitação e relevância [concluida]
- Refs: US-039, AC-120, AC-121, AC-122, AC-123, AC-124, AC-125
- Arquivos: apps/api/prisma/schema.prisma, apps/api/prisma/migrations, apps/api/src/modules/catalog/domain/storefront.ts, apps/api/src/modules/catalog/domain/storefront.spec.ts, apps/api/src/modules/catalog/application/storefront.repository.ts, apps/api/src/modules/catalog/application/list-storefront.use-case.ts, apps/api/src/modules/catalog/infra/prisma-storefront.repository.ts, apps/api/src/modules/catalog/http/storefront.dto.ts, apps/api/src/modules/catalog/http/products.controller.ts, apps/api/test/support/product-test-kit.ts, apps/api/test/storefront-search.e2e-spec.ts, packages/api-client/openapi.json, packages/api-client/src/schema.d.ts, docs/API.md, docs/DATA_MODEL.md, docs/adr/0007-busca-postgres-fts.md
- Notas:
  - **Primeira tarefa.** Migração:
    - extensões `unaccent` e `pg_trgm`;
    - configuração de texto `pt_unaccent` (português com `unaccent`);
    - uma função `IMMUTABLE` que tira os acentos (o `unaccent` puro não é imutável e não serve em índice);
    - coluna `products.search_vector` com índice GIN, mantida por gatilhos (ASM-040): `BEFORE INSERT OR UPDATE` no produto, e `AFTER UPDATE OF name` na categoria e `AFTER UPDATE OF store_name` na loja, que tocam os produtos dela;
    - índice de trigramas no título sem acentos, para os erros de digitação.
  - Pesos: título A; categoria e loja B; descrição C. Consulta com `websearch_to_tsquery('pt_unaccent', q)`: aspas e sinais viram texto, sem quebrar (AC-124). O termo é sempre parâmetro, nunca concatenado.
  - Erros de digitação (AC-122): conta primeiro os que casam de verdade; se forem menos de 5, entram também os de título parecido (`word_similarity > 0,4`, ASM-042), depois deles.
  - Relevância: nova ordenação `relevance`, padrão quando há termo e recusada sem ele. O cursor leva a nota (número) e o id; ele também guarda um resumo do termo, para recusar o uso com outro termo (AC-125).
  - **Passou pelo revisor:** duas mudanças pedidas e feitas. O caractere nulo no termo dava 500 (agora caracteres de controle em `q`, `category` e `seller` são 400), e o ADR-0007, o DATA_MODEL e o API.md foram alinhados ao código. Das sugestões entraram: o `search_path` da função sem acentos (para o schema `extensions` do Supabase), o `textHashOf` no domínio, com teste, e o registro no ADR do índice de trigramas que ficou de fora.
  - Feito assim:
    - **Duas consultas de texto:** `qa` (todas as palavras, pelo `websearch_to_tsquery`) e `qo` (qualquer uma, montada com os radicais do termo e convertida direto com `::tsquery`; o `to_tsquery` reduziria os radicais de novo, e "ateli" viraria "atel").
    - **Nota em faixas** num `LATERAL`, usada na ordem e no cursor; o cursor de relevância guarda a nota, o id e um resumo do termo.
    - **Erros de digitação:** `word_similarity` > 0,4, medido num Postgres descartável (ASM-042). O 0,3 da nota original faria "calca" trazer as camisas.
    - **Prova por mutação:** 9 defeitos injetados. Dois escaparam na primeira rodada (a faixa de todas as palavras e o peso de categoria e loja); os testes foram reforçados, e os 9 passaram a derrubar o critério certo.

## T-034 — Cor, loja e contagens na API [concluida]
- Refs: US-040, AC-126, AC-127, AC-128, AC-129
- Arquivos: apps/api/prisma/schema.prisma, apps/api/prisma/migrations, apps/api/src/modules/catalog/domain/color-family.ts, apps/api/src/modules/catalog/domain/color-family.spec.ts, apps/api/src/modules/catalog/domain/storefront.ts, apps/api/src/modules/catalog/application/storefront.repository.ts, apps/api/src/modules/catalog/application/list-storefront.use-case.ts, apps/api/src/modules/catalog/infra/prisma-storefront.repository.ts, apps/api/src/modules/catalog/http/storefront.dto.ts, apps/api/src/modules/catalog/http/products.controller.ts, apps/api/test/support/product-test-kit.ts, apps/api/test/storefront-listing.e2e-spec.ts, apps/api/test/storefront-facets.e2e-spec.ts, packages/api-client/openapi.json, packages/api-client/src/schema.d.ts, docs/API.md, docs/DATA_MODEL.md
- Notas:
  - **Depende da T-033** (mesmos arquivos de leitura).
  - Família de cor (ASM-041): função SQL `IMMUTABLE` `color_family(hex)` e coluna gerada `product_variants.color_family`, com índice. O domínio guarda a lista das 12 famílias, com nome e amostra, para a resposta e para o site.
  - `color` (lista de famílias) entra no `EXISTS` da mesma variante; `seller` passa a aceitar lista (ASM-044).
  - Contagens (`facets=true`): uma consulta por dimensão (tamanho, cor, loja, condição), cada uma com todos os filtros menos o da própria dimensão. Só na primeira página (sem `cursor`). As opções marcadas aparecem mesmo com zero.
  - Feito assim:
    - **Cor no banco:** `color_family(hex)` decide por croma e luminosidade (preto, cinza, branco) e depois pela faixa do matiz. Testada contra 27 cores num Postgres descartável; o roxo clássico (`#800080`, matiz 300) obrigou a estender o roxo até 320.
    - **Contagens:** `facet(dimensão)` reaproveita os mesmos filtros da listagem com um `omit`; tamanho e cor contam pela variante (`JOIN`), loja e condição pelo produto. As quatro rodam juntas.
    - **Loja desconhecida no filtro:** 400, como pede o AC-127, conferida pela mesma consulta do perfil público. Dois testes da T-026 mudaram por decisão desta spec (`facets: null` na resposta e loja suspensa no filtro), sem afrouxar nada.
    - **Prova por mutação:** 7 defeitos injetados; os 7 derrubaram o critério certo.

## T-035 — Sugestões na API [concluida]
- Refs: US-041, AC-130
- Arquivos: apps/api/src/app.module.ts, apps/api/src/modules/search/search.module.ts, apps/api/src/modules/search/application/suggestions.repository.ts, apps/api/src/modules/search/application/suggest.use-case.ts, apps/api/src/modules/search/infra/prisma-suggestions.repository.ts, apps/api/src/modules/search/http/suggestions.dto.ts, apps/api/src/modules/search/http/suggestions.controller.ts, apps/api/test/search-suggestions.e2e-spec.ts, packages/api-client/openapi.json, packages/api-client/src/schema.d.ts, docs/API.md
- Notas:
  - **Depende da T-033** (a coluna `search_vector` e a função sem acentos). Módulo próprio, `search` (spec 03), para não disputar arquivos com a T-034: pode rodar em paralelo com ela.
  - Prefixo: `to_tsquery('pt_unaccent', 'vest:*')`, montado palavra a palavra só com letras e números. Produtos: visíveis e disponíveis, até 6, mais relevantes primeiro, com foto, preço, loja e o endereço `/loja/{loja}/{produto}`. Categorias: ativas, até 3, pelo nome sem acentos (`ILIKE` com prefixo de palavra).
  - Menos de 2 letras: resposta vazia, sem consulta. Rota pública, `Cache-Control: no-store`.
  - Feito assim (Backend, integrado pelo orquestrador):
    - **Prefixo seguro:** o domínio (`suggestion-term.ts`) reduz o termo a até 5 palavras só de letras e números; cada uma vira `palavra:*` com pesos A e B (título, categoria e loja; a descrição não sugere). Tudo vai como parâmetro.
    - **Categorias** ordenadas pelo nome sem acentos: o `ORDER BY c.name` dependia da collation do banco.
    - **Passou pelo revisor:** aprovado, sem bloqueios. Ficaram na fila o rate limit da API (a rota é chamada a cada letra) e a regra de "à venda" repetida entre `search` e `catalog`.
    - **Integração:** o rebase sobre a T-034 conflitou só no API.md; o contrato gerado foi refeito e saiu igual.
    - **Prova por mutação:** 25 defeitos injetados; dois escaparam na primeira rodada (um erro do script e um teste fraco na ordem das categorias), e os 25 passaram a derrubar o critério certo.

## T-036 — Site: página de busca e filtros com contagens [pendente]
- Refs: US-042, AC-131, AC-132, AC-133, AC-134
- Arquivos: apps/web/app/(store)/busca/page.tsx, apps/web/app/(store)/busca/page.spec.tsx, apps/web/lib/storefront/filters.ts, apps/web/lib/storefront/filters.spec.ts, apps/web/lib/api/storefront.ts, apps/web/lib/api/storefront.spec.ts, apps/web/components/listing-filters.tsx, apps/web/components/listing-filters.spec.tsx, apps/web/components/color-swatch.tsx, apps/web/app/(store)/c/[slug]/page.tsx, apps/web/app/(store)/c/[slug]/page.spec.tsx, apps/web/app/(store)/loja/[store]/page.tsx, apps/web/app/(store)/actions.ts
- Notas:
  - **Depende da T-033, da T-034 e das telas da vitrine (T-029 a T-031)**, que ainda esperam o teste no navegador. Vale a mesma regra delas: branch local sobre a da T-031 e PR só depois que elas entrarem.
  - Reaproveita os filtros, a grade e o "Carregar mais" da T-029; só acrescenta o termo, a relevância, a cor, a loja e as contagens.
  - Rota dinâmica (`force-dynamic`), sem cache de página (ASM-043).

## T-037 — Site: caixa de busca com sugestões [pendente]
- Refs: US-043, AC-135, AC-136, AC-137, AC-138
- Arquivos: apps/web/components/search-box.tsx, apps/web/components/search-box.spec.tsx, apps/web/lib/search/suggestions.ts, apps/web/lib/search/suggestions.spec.ts, apps/web/app/api/suggestions/route.ts, apps/web/app/api/suggestions/route.spec.ts, apps/web/components/site-header.tsx, apps/web/components/site-header.spec.tsx
- Notas:
  - **Depende da T-035.** Não depende das telas da vitrine: o cabeçalho já está na `main`.
  - Regras fora do React em `lib/search/suggestions.ts` (espera de 250 ms, descarte das respostas atrasadas, montagem do endereço), testadas sem tela.
  - O navegador pede `/api/suggestions?q=`, no próprio site, que consulta a API sem cache, como a disponibilidade da T-030: a API continua sem CORS aberto.
  - Combobox pelo padrão da WAI-ARIA (`role="combobox"`, `aria-expanded`, `aria-activedescendant`, `role="listbox"`), com uma região `aria-live` que diz quantas sugestões há.
