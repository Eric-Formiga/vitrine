# Tasks: Vitrine — listagem, página do produto, página da loja e demonstração

> feature: vitrine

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
-->

## T-026 — Listagem pública na API: visíveis, filtros, ordenação e cursor [concluida]
- Refs: US-032, AC-087, AC-088, AC-089, AC-090, AC-091, AC-092, AC-093
- Arquivos: apps/api/prisma/schema.prisma, apps/api/prisma/migrations, apps/api/src/modules/catalog/catalog.module.ts, apps/api/src/modules/catalog/domain/storefront.ts, apps/api/src/modules/catalog/domain/storefront.spec.ts, apps/api/src/modules/catalog/application/storefront.repository.ts, apps/api/src/modules/catalog/application/list-storefront.use-case.ts, apps/api/src/modules/catalog/infra/prisma-storefront.repository.ts, apps/api/src/modules/catalog/http/storefront.dto.ts, apps/api/src/modules/catalog/http/products.controller.ts, apps/api/test/support/product-test-kit.ts, apps/api/test/storefront-listing.e2e-spec.ts, packages/api-client/openapi.json, packages/api-client/src/schema.d.ts, docs/API.md, docs/DATA_MODEL.md
- Notas:
  - **Primeira tarefa; não depende do PR #36.** `GET /v1/products`, com `@Public()`.
  - Leitura separada da escrita: uma porta nova, `StorefrontRepository`, para as rotas públicas não passarem pelo `ProductRepository` do vendedor.
  - "Visível" e "disponível" ficam num lugar só e servem a todas as rotas públicas: produto `ACTIVE` de loja `APPROVED`; variante ativa com `stock - reserved > 0`.
  - Parâmetros: `category`, `size` (lista), `priceMin`, `priceMax`, `condition`, `promo`, `includeSoldOut`, `seller` (slug, usado pela página da loja), `sort` (`newest`, `price_asc`, `price_desc`), `limit` (até 24) e `cursor`.
  - Tamanho, preço e promoção vão num `EXISTS` só, sobre a mesma variante (AC-089). Dois filtros separados dariam "M até R$ 100,00" para um produto que só tem P a esse preço. Sem "incluir esgotados", a variante também precisa estar disponível.
  - Cursor: opaco, com a ordenação, o valor do último item e o id. É por posição na ordem, e não por `OFFSET`, que repetiria itens quando um produto novo entra. Um cursor de outra ordenação responde 400.
  - Com "incluir esgotados", a ordem começa por disponível ou não (AC-093), e o cursor leva isso também.
  - Categoria: a árvore já é lida inteira; os ids das descendentes ativas saem dela.
  - Índice para os mais novos: `(status, published_at DESC, id)`. O de preço já existe.
  - SQL com `Prisma.sql` e parâmetros; nada concatenado.
  - Feito assim:
    - **Leitura:** `PrismaStorefrontRepository.list` é uma consulta só. "Esgotado" é calculado num `LATERAL` e entra na ordem e no cursor; o preço "de" vem da variante ativa mais barata.
    - **Cursor:** base64url de `{ sort, soldOut, key, id }`, conferido com Zod antes de chegar ao banco: cada ordenação só aceita o próprio tipo de chave.
    - **Preço vazio** (`priceMax=`) é 400, e não zero: um formulário com o campo em branco esconderia todos os produtos.
    - **Prova por mutação:** 12 defeitos injetados (loja suspensa, reservado, variante arquivada, categoria arquivada, subcategorias, desempate, cursor, promoção e preço "de"); os 12 derrubaram o teste do critério certo.

## T-027 — Detalhe, disponibilidade e lojas na API [concluida]
- Refs: AC-099, AC-100, AC-101, US-035, AC-107, AC-110
- Arquivos: apps/api/src/modules/catalog/catalog.module.ts, apps/api/src/modules/catalog/domain/storefront.ts, apps/api/src/modules/catalog/domain/storefront.spec.ts, apps/api/src/modules/catalog/application/storefront.repository.ts, apps/api/src/modules/catalog/application/get-storefront-product.use-case.ts, apps/api/src/modules/catalog/application/get-availability.use-case.ts, apps/api/src/modules/catalog/application/list-stores.use-case.ts, apps/api/src/modules/catalog/infra/prisma-storefront.repository.ts, apps/api/src/modules/catalog/http/storefront.dto.ts, apps/api/src/modules/catalog/http/products.controller.ts, apps/api/src/modules/catalog/http/stores.controller.ts, apps/api/test/storefront-product.e2e-spec.ts, apps/api/test/storefront-stores.e2e-spec.ts, packages/api-client/openapi.json, packages/api-client/src/schema.d.ts, docs/API.md
- Notas:
  - **Depende da T-026** (porta, "visível" e DTOs).
  - Rotas públicas: `GET /v1/stores/{loja}/products/{produto}`, `GET /v1/products/{id}/availability`, `GET /v1/stores` e `GET /v1/stores/{loja}`. O `docs/API.md` troca o `/products/{slug}` e o `/stores/{slug}/products` por estas (ASM-033).
  - Os formatos de saída são montados campo a campo, nunca com o registro do banco inteiro: a tabela `sellers` tem documento, chave Pix e comissão. O teste do AC-107 compara a lista exata de campos.
  - Disponibilidade: `{ soldOut, variants: [{ id, available, lowStock }] }`, com `lowStock` igual a 1, 2 ou nulo (ASM-035). As variantes da página do produto trazem os mesmos dois campos.
  - **Passou pelo revisor:** aprovado, sem bloqueios. As três sugestões entraram: esta nota, o teste de `availabilityOf` e o Instagram preenchido no AC-107.
  - Feito assim:
    - **Leitura:** a mesma porta `StorefrontRepository` da T-026, com o "visível" num objeto só (`VISIBLE`) para as consultas de um produto.
    - **Categoria:** o caminho tem só as categorias ativas; o guia de medidas e o tipo de tamanho vêm da categoria do produto. As variantes saem na ordem dos tamanhos (`sortVariants`).
    - **Prova por mutação:** 12 defeitos injetados. Dois escaparam na primeira rodada (reservado no detalhe e "últimas 3"); os testes foram reforçados, e os 12 passaram a derrubar o critério certo.

## T-028 — A API avisa o site quando o catálogo muda [concluida]
- Refs: US-037, AC-112, AC-114, AC-115
- Arquivos: apps/api/src/shared/config/env.ts, apps/api/src/shared/config/env.spec.ts, apps/api/src/app.module.ts, apps/api/src/modules/storefront-cache/storefront-cache.module.ts, apps/api/src/modules/storefront-cache/domain/cache-tags.ts, apps/api/src/modules/storefront-cache/domain/cache-tags.spec.ts, apps/api/src/modules/storefront-cache/application/site-cache.port.ts, apps/api/src/modules/storefront-cache/application/announce-change.service.ts, apps/api/src/modules/storefront-cache/infra/http-site-cache.ts, apps/api/src/modules/catalog/catalog.module.ts, apps/api/src/modules/catalog/application/publish-product.use-case.ts, apps/api/src/modules/catalog/application/update-product.use-case.ts, apps/api/src/modules/catalog/application/archive-product.use-case.ts, apps/api/src/modules/catalog/application/replace-variants.use-case.ts, apps/api/src/modules/catalog/application/replace-images.use-case.ts, apps/api/src/modules/catalog/application/adjust-stock.use-case.ts, apps/api/src/modules/catalog/application/variant.repository.ts, apps/api/src/modules/catalog/infra/prisma-variant.repository.ts, apps/api/src/modules/catalog/application/moderate-product.use-case.ts, apps/api/src/modules/catalog/application/create-category.use-case.ts, apps/api/src/modules/catalog/application/update-category.use-case.ts, apps/api/src/modules/catalog/application/archive-category.use-case.ts, apps/api/src/modules/catalog/application/restore-category.use-case.ts, apps/api/src/modules/sellers/application/decide-seller.use-case.ts, apps/api/test/storefront-cache.e2e-spec.ts, .env.example, docs/ARCHITECTURE.md
- Notas:
  - **Depende da T-027**, para o teste ver o dado novo na rota pública. Pode rodar em paralelo com a T-029: uma só mexe na API, a outra só no site.
  - Etiquetas: `product:{id}`, `store:{slug}`, `categories` e `catalog`, que cobre todas as listas. Uma etiqueta só para as listas é simples e barata com o tamanho deste catálogo.
  - O caso de uso grava e, depois do commit, enfileira `storefront.revalidate` (porta `JobQueue`). O worker faz o `POST` no site, com prazo curto e novas tentativas da fila.
  - Falha ao enfileirar vira log, nunca erro para o vendedor (AC-114).
  - Variáveis novas, opcionais: `SITE_URL` e `REVALIDATE_SECRET` (32 caracteres ou mais). Sem elas, nada é enfileirado. As duas entram no `.env.example`.
  - Estoque: o `UPDATE` do ajuste já devolve o valor novo; ele passa a devolver também o anterior, e só a passagem entre zero e maior que zero avisa (AC-115).
  - Feito assim:
    - **Módulo `storefront-cache`** (global): `AnnounceChangeService.announce(change)` enfileira e nunca lança; o worker resolve o slug da loja e chama a porta `SiteCache` (`HttpSiteCache`: `POST {SITE_URL}/api/revalidate`, cabeçalho `x-revalidate-secret`, corpo `{ tags }`, prazo de 5 s). É o mesmo formato que a rota do site (T-029) aceita.
    - **Quem anuncia:** publicar, editar, grade, fotos, arquivar, suspender e reativar o produto, as quatro escritas de categoria e as decisões sobre a loja. Sempre depois da gravação: escrita recusada não chega a anunciar.
    - **Estoque:** o `UPDATE` do ajuste lê o valor anterior num subselect com `FOR UPDATE`; avisa quando o livre (estoque menos reservado) passa por zero.
    - **Teste com um site de verdade:** um servidor HTTP local recebe os avisos; ele falha duas vezes para provar as novas tentativas da fila, e os avisos são contados, um por escrita.
    - **Prova por mutação:** 8 defeitos injetados. Um escapou na primeira rodada (arquivar sem aviso: o aviso atrasado do passo anterior era contado); a espera passou a contar avisos, e os 8 passaram a derrubar o critério certo.

## T-029 — Site: página da categoria, cartões e cache [pendente]
- Refs: US-033, AC-094, AC-095, AC-096, AC-097, AC-098, AC-113
- Arquivos: apps/web/next.config.ts, apps/web/lib/api/storefront.ts, apps/web/lib/api/storefront.spec.ts, apps/web/lib/api/categories.ts, apps/web/lib/cache-tags.ts, apps/web/lib/storefront/filters.ts, apps/web/lib/storefront/filters.spec.ts, apps/web/lib/storefront/category-path.ts, apps/web/lib/storefront/category-path.spec.ts, apps/web/lib/money.ts, apps/web/lib/money.spec.ts, apps/web/components/product-card.tsx, apps/web/components/product-card.spec.tsx, apps/web/components/product-grid.tsx, apps/web/components/product-grid.spec.tsx, apps/web/components/listing-filters.tsx, apps/web/components/listing-filters.spec.tsx, apps/web/components/load-failure.tsx, apps/web/app/(store)/actions.ts, apps/web/app/(store)/c/[slug]/page.tsx, apps/web/app/(store)/c/[slug]/page.spec.tsx, apps/web/app/(store)/c/[slug]/loading.tsx, apps/web/app/not-found.tsx, apps/web/app/api/revalidate/route.ts, apps/web/app/api/revalidate/route.spec.ts
- Notas:
  - **Depende da T-026, da T-027 e do PR #36 na `main`**, que também mexe no `next.config.ts` (libera as fotos do Supabase no `next/image`).
  - `lib/storefront/filters.ts` é puro: lê o endereço, descarta o que for inválido (AC-095) e monta o endereço de volta. A página, o "Carregar mais" e a página da loja usam o mesmo arquivo.
  - Filtros num `<form method="get">`: funcionam sem JavaScript e deixam o endereço compartilhável de graça.
  - "Carregar mais": Server Action que recebe os filtros e o cursor e devolve a próxima página.
  - Cache: `fetch` com `next: { tags, revalidate: 300 }`. Os 5 minutos são a rede de segurança do AC-114.
  - `POST /api/revalidate`: segredo no cabeçalho, comparado em tempo constante como no webhook do Asaas; etiquetas conferidas contra a lista conhecida. No Next 16, o `revalidateTag` pede um segundo argumento: usar `{ expire: 0 }`, para a próxima visita já vir nova.
  - API fora do ar não pode virar 404 (AC-097): `lib/api/storefront.ts` devolve "não existe" e "falhou" como resultados diferentes. O erro não fica guardado no cache.

## T-030 — Site: página do produto [pendente]
- Refs: US-034, AC-102, AC-103, AC-104, AC-105, AC-106, AC-109
- Arquivos: apps/web/lib/storefront/variant-picker.ts, apps/web/lib/storefront/variant-picker.spec.ts, apps/web/lib/api/availability.ts, apps/web/lib/api/availability.spec.ts, apps/web/components/product-view.tsx, apps/web/components/product-view.spec.tsx, apps/web/components/product-gallery.tsx, apps/web/components/size-guide.tsx, apps/web/components/size-guide.spec.tsx, apps/web/components/more-from-store.tsx, apps/web/components/more-from-store.spec.tsx, apps/web/app/(store)/loja/[store]/[product]/page.tsx, apps/web/app/(store)/loja/[store]/[product]/page.spec.tsx, apps/web/app/api/availability/[id]/route.ts, apps/web/app/api/availability/[id]/route.spec.ts
- Notas:
  - **Depende da T-029** (cartões, preço, cache e cliente da API). Pode rodar em paralelo com a T-031.
  - `variant-picker.ts` é puro: recebe variantes, disponibilidade e a escolha; devolve o preço, as fotos da cor, os tamanhos riscados e o aviso de últimas unidades.
  - Disponibilidade: o navegador pede a `/api/availability/{id}`, no próprio site, que consulta a API sem cache. Assim a API continua sem CORS aberto.
  - Guia de medidas no elemento nativo `<dialog>`: Esc e foco já vêm prontos.
  - Cores e tamanhos são botões de opção (`radio`), para funcionar pelo teclado. O esgotado é riscado e também dito em texto para o leitor de tela.
  - Foco e teclado do guia e a troca de fotos são conferidos no navegador, no fim da tarefa.

## T-031 — Site: página da loja e home [pendente]
- Refs: AC-108, US-036, AC-111
- Arquivos: apps/web/lib/api/stores.ts, apps/web/lib/api/stores.spec.ts, apps/web/components/store-header.tsx, apps/web/components/store-header.spec.tsx, apps/web/components/store-list.tsx, apps/web/components/store-list.spec.tsx, apps/web/app/(store)/loja/[store]/page.tsx, apps/web/app/(store)/loja/[store]/page.spec.tsx, apps/web/app/(store)/page.tsx, apps/web/app/(store)/page.spec.tsx
- Notas:
  - **Depende da T-029.** Pode rodar em paralelo com a T-030.
  - A página da loja é a listagem com `seller` fixo: reaproveita os filtros, a grade e o "Carregar mais".
  - Home: novidades e lojas são buscadas cada uma por si; se uma falhar, a outra aparece. Mesmo padrão do menu de departamentos (AC-025).

## T-032 — Demonstração: 6 lojas e 48 produtos [concluida]
- Refs: US-038, AC-116, AC-117, AC-118, AC-119
- Arquivos: apps/api/package.json, package.json, apps/api/src/scripts/seed-demo.ts, apps/api/src/scripts/demo/stores.ts, apps/api/src/scripts/demo/products.ts, apps/api/src/scripts/demo/photos.ts, apps/api/src/scripts/demo/photo-importer.ts, apps/api/src/modules/media/application/storage-gateway.port.ts, apps/api/src/modules/media/infra/supabase-storage.gateway.ts, apps/api/test/support/storage-test-kit.ts, apps/api/test/seed-demo.e2e-spec.ts, pnpm-lock.yaml, docs/ROADMAP.md
- Notas:
  - **O código e os testes só dependem da T-023**, já na `main`, e usam o Storage falso e fotos de mentira. **Rodar de verdade depende do Supabase no ar.**
  - A lista de fotos (origem, autor, licença, texto alternativo) vai para o dono aprovar **antes** de o comando rodar de verdade.
  - Lojas e produtos são achados pelo slug: existe, não mexe; falta, cria. Mesmo padrão do seed de categorias (AC-024).
  - O produto nasce rascunho, recebe a grade e as fotos e só então é publicado, pelas regras da T-023. Se as fotos falharem, fica rascunho, e a próxima rodada continua dali (AC-118).
  - Fotos: baixar, reduzir (lado maior até 1600 px, WebP) e enviar. O redutor (`sharp`) é dependência nova; conferir a versão antes de instalar.
  - Lojas com CPF fictício válido, cifrado pelo cofre da API, e a chave Pix de teste do sandbox. Contas donas com e-mail `.invalid`, que ninguém usa para entrar.
  - Feito assim (Backend, integrado pelo orquestrador):
    - **Mesmas regras da API:** o seed monta os casos de uso do catálogo (criar, grade, fotos, publicar) com os repositórios Prisma, sem pular nenhuma regra. O aviso ao site da T-028 fica mudo aqui: o seed roda antes das visitas, e as páginas expiram sozinhas.
    - **Antes de gravar:** confere o catálogo inteiro (lojas, CPFs, produtos, fotos com autor, origem, licença e texto alternativo), o Storage e as categorias. Qualquer falha para o comando sem escrever nada.
    - **Fotos:** 48, uma por produto, todas do Pexels, abertas e conferidas, sem rosto. 14 peças foram trocadas por falta de foto boa. O `photo-importer` baixa, reduz com o `sharp` (lado maior até 1600 px, WebP) e envia pelo `StorageGateway.put`, que é novo.
    - **Esgotado:** nasce com 1 unidade para poder ser publicado, e o estoque volta a zero logo depois.
    - **Integração:** o rebase sobre a `main` duplicou uma entrada do lockfile (a #45 e esta tarefa subiram o mesmo pacote); o lockfile foi refeito a partir do da `main`, só com o `sharp` a mais.
    - **Prova por mutação:** 4 defeitos injetados (Storage não conferido antes, loja recriada, esgotado com estoque, foto sem licença); os 4 derrubaram o critério certo.
    - **Fotos aprovadas pelo dono** em 20/12/2026, numa página privada com as 48 (inclusive as três com marca visível: Lee, três listras e Wilson's). Falta só o Supabase no ar para rodar de verdade.
