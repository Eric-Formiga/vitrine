# Tasks: Carrinho — visitante e conta, preço e estoque conferidos, frete por loja e endereços

> feature: carrinho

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

## T-038 — Carrinho na API: visitante, token, adicionar, mudar e tirar [concluida]
- Refs: US-044, AC-139, AC-140, AC-141, AC-142
- Arquivos: apps/api/prisma/schema.prisma, apps/api/prisma/migrations, apps/api/src/app.module.ts, apps/api/src/shared/auth/public.decorator.ts, apps/api/src/modules/identity/http/clerk-auth.guard.ts, apps/api/src/modules/cart/cart.module.ts, apps/api/src/modules/cart/domain/cart.ts, apps/api/src/modules/cart/domain/cart.spec.ts, apps/api/src/modules/cart/domain/cart-errors.ts, apps/api/src/modules/cart/domain/cart-token.ts, apps/api/src/modules/cart/application/cart.repository.ts, apps/api/src/modules/cart/application/add-item.use-case.ts, apps/api/src/modules/cart/application/change-item.use-case.ts, apps/api/src/modules/cart/infra/prisma-cart.repository.ts, apps/api/src/modules/cart/http/cart.dto.ts, apps/api/src/modules/cart/http/cart-owner.decorator.ts, apps/api/src/modules/cart/http/cart.controller.ts, apps/api/test/support/cart-test-kit.ts, apps/api/test/cart-items.e2e-spec.ts, packages/api-client/openapi.json, packages/api-client/src/schema.d.ts, docs/API.md, docs/DATA_MODEL.md
- Notas:
  - **Primeira tarefa.** Tabelas `carts` (`user_id` único e nulo para visitante, `token_hash` único e nulo para conta, `last_used_at`) e `cart_items` (`cart_id`, `variant_id` único no carrinho, `quantity`, `price_seen_cents`, `added_at`).
  - Login opcional (ASM-049): um decorator novo, `@OptionalAuth()`, faz o guard ler o token quando ele vem e seguir sem erro quando não vem. Com login, vale o carrinho da conta; sem, o do cabeçalho `X-Cart-Token`.
  - Token (ASM-045): 32 bytes aleatórios em base64url; no banco, só o SHA-256. Devolvido no corpo da resposta que cria o carrinho (`cartToken`) e nunca mais.
  - "À venda" vem de `shared/storefront/for-sale.ts`. Disponível = estoque menos reservado. Quantidade de 1 a 10, no máximo o disponível; até 50 itens diferentes.
  - Produto da própria loja (RN-16): a conta tem loja e a variante é dela → 422 `OWN_PRODUCT`.
  - **Passou pelo revisor:** aprovado, sem bloqueios. Das sugestões entraram duas: a quantidade é conferida antes de criar o carrinho do visitante (um erro não deixa carrinho vazio para trás), e o "adicionar" trava o carrinho (`FOR UPDATE`), para dois pedidos ao mesmo tempo não se perderem nem furarem o limite de 50. A terceira (RN-16 na junção) foi para a T-039.
  - Feito assim:
    - **Login opcional:** `@OptionalAuth()` no `ClerkAuthGuard`; só o carrinho usa. Sem `Authorization`, segue como visitante; com ele, confere como sempre.
    - **Dono do carrinho:** o decorator `@CurrentCartOwner()` decide entre a conta e o token do `X-Cart-Token`; token fora do formato nem chega ao banco.
    - **Corrida provada:** sem a trava, cinco "adicionar 1" ao mesmo tempo perdem atualizações em 3 de 3 rodadas; com ela, nunca.
    - **Prova por mutação:** 10 defeitos injetados (esgotada, disponível, máximo por item, soma, limite de itens, RN-16, token cru, item de outro carrinho, login opcional e loja suspensa); os 10 derrubaram o critério certo.

## T-039 — Carrinho conferido, junção e limpeza [concluida]
- Refs: US-045, AC-143, AC-144, AC-145, US-046, AC-146, AC-147
- Arquivos: apps/api/src/modules/cart/cart.module.ts, apps/api/src/modules/cart/domain/cart.ts, apps/api/src/modules/cart/domain/cart.spec.ts, apps/api/src/modules/cart/application/cart.repository.ts, apps/api/src/modules/cart/application/read-cart.use-case.ts, apps/api/src/modules/cart/application/merge-carts.use-case.ts, apps/api/src/modules/cart/application/clean-guest-carts.use-case.ts, apps/api/src/modules/cart/infra/prisma-cart.repository.ts, apps/api/src/modules/cart/http/cart.dto.ts, apps/api/src/modules/cart/http/cart.controller.ts, apps/api/test/support/cart-test-kit.ts, apps/api/test/cart-read.e2e-spec.ts, apps/api/test/cart-merge.e2e-spec.ts, packages/api-client/openapi.json, packages/api-client/src/schema.d.ts, docs/API.md
- Notas:
  - **Depende da T-038.**
  - A leitura recalcula tudo e é uma regra pura no domínio (`reviewCart`): agrupa por loja, marca `priceChanged`, `unavailable` e `adjusted`, e soma só o que está disponível. Depois grava o preço visto e as quantidades ajustadas (ASM-046).
  - Junção numa transação com o carrinho da conta travado (`FOR UPDATE`): soma por variante, limita ao disponível e a 10, apaga o de visitante.
  - A junção confere de novo o RN-16 (sugestão do Revisor na T-038): a variante da própria loja do vendedor fica de fora da soma.
  - Feito assim:
    - **Leitura pura:** `reviewCart` (domínio) recebe as linhas como estão no banco e devolve o que mostrar e o que gravar; o repositório traz o "à venda" como uma coluna, para o item indisponível continuar aparecendo, marcado.
    - **Junção:** trava os dois carrinhos (`FOR UPDATE`); sem carrinho na conta, o do visitante é adotado e perde o que for da loja da pessoa. `@RequiredAuth()` torna a rota obrigatória dentro do controller de login opcional.
    - **Limpeza:** fila `cart.clean-guest-carts`, todo dia às 4h.
    - **Prova por mutação:** 10 defeitos injetados. Dois escaparam na primeira rodada; o da RN-16 na junção com carrinho existente ganhou teste e passou a ser pego. O do limite ao disponível na junção é equivalente: a resposta da junção lê o carrinho, e a leitura já ajusta ao disponível (AC-144). O limite fica como segunda proteção.
  - Limpeza diária pela fila (`cart.clean-guest-carts`, como a limpeza de imagens da T-024): carrinhos de visitante com `last_used_at` de mais de 30 dias.

## T-040 — Frete pelo CEP no carrinho [concluida]
- Refs: US-047, AC-148, AC-149, AC-150
- Arquivos: apps/api/src/shared/text/zip-region.ts, apps/api/src/shared/text/zip-region.spec.ts, apps/api/src/modules/cart/domain/shipping-quote.ts, apps/api/src/modules/cart/domain/shipping-quote.spec.ts, apps/api/src/modules/cart/application/read-cart.use-case.ts, apps/api/src/modules/cart/infra/prisma-cart.repository.ts, apps/api/src/modules/cart/http/cart.dto.ts, apps/api/src/modules/cart/http/cart.controller.ts, apps/api/test/cart-shipping.e2e-spec.ts, packages/api-client/openapi.json, packages/api-client/src/schema.d.ts, docs/API.md
- Notas:
  - **Depende da T-039** (a leitura do carrinho).
  - Faixas de CEP por estado (Correios) no código, e estado → região. Função pura, sem rede.
  - Frete por loja (ASM-048): o valor da região na tabela da loja; grátis quando o subtotal da loja (só os disponíveis) alcança o limite dela; prazo = `handling_days` (ASM-047). Loja sem tabela: frete indisponível, fora do total, com aviso.
  - Feito assim:
    - **Faixas de CEP** dos 27 estados (Correios) em `shared/text/zip-region.ts`, com estado → região; `00000` a `00999` não é de nenhum estado e vira 400.
    - **Frete** em `quoteShipping` (domínio do carrinho); a leitura só cota as lojas com algo disponível no carrinho. O item da loja sem tabela continua no subtotal; só o frete dela fica fora do total, e o checkout vai barrá-la.
    - **Prova por mutação:** 5 defeitos injetados (região, frete grátis, total, CEP fora da faixa e loja sem nada disponível); os 5 derrubaram o critério certo.

## T-041 — Endereços na API [concluida]
- Refs: US-048, AC-151, AC-152
- Arquivos: apps/api/prisma/schema.prisma, apps/api/prisma/migrations, apps/api/src/app.module.ts, apps/api/src/modules/addresses/addresses.module.ts, apps/api/src/modules/addresses/domain/address.ts, apps/api/src/modules/addresses/domain/address.spec.ts, apps/api/src/modules/addresses/application/address.repository.ts, apps/api/src/modules/addresses/application/list-addresses.use-case.ts, apps/api/src/modules/addresses/application/get-address.use-case.ts, apps/api/src/modules/addresses/application/create-address.use-case.ts, apps/api/src/modules/addresses/application/update-address.use-case.ts, apps/api/src/modules/addresses/application/delete-address.use-case.ts, apps/api/src/modules/addresses/infra/prisma-address.repository.ts, apps/api/src/modules/addresses/http/address.dto.ts, apps/api/src/modules/addresses/http/addresses.controller.ts, apps/api/test/addresses.e2e-spec.ts, packages/api-client/openapi.json, packages/api-client/src/schema.d.ts, docs/API.md, docs/DATA_MODEL.md
- Notas:
  - **Independente das outras tarefas da API:** pode rodar em paralelo. Migração própria, depois da do carrinho se as duas chegarem juntas.
  - Tabela `addresses`: `user_id`, `label`, `recipient_name`, `zip_code` (8 dígitos), `street`, `number`, `complement`, `district`, `city`, `state` (UF), `is_default`, datas. No máximo um principal por pessoa (índice único parcial `WHERE is_default`).
  - Contrato combinado com o site (T-043): `{ id, label, recipientName, zipCode, street, number, complement, district, city, state, isDefault, createdAt }`.
  - Feito assim (Backend, integrado pelo orquestrador):
    - **Um caso de uso por arquivo** (listar, abrir, criar, editar, apagar), no lugar do arquivo único previsto.
    - **Escritas serializadas por pessoa:** a transação trava a linha da pessoa (`FOR NO KEY UPDATE`), então o limite de 10 e a troca de principal valem mesmo com pedidos ao mesmo tempo. A troca desmarca antes de marcar.
    - **Passou pelo revisor:** um bloqueio, corrigido. O índice "um principal por pessoa" só existia na migração, e a próxima migração gerada o apagaria (provado num Postgres descartável). Ele passou a ser declarado no schema, como o do SKU. A trava ficou mais leve, como ele sugeriu. Foram para a fila: o mesmo desvio na `color_family` da T-034 e as FKs `RESTRICT` para `users`, que vão travar a exclusão de conta (LGPD).
    - **Prova por mutação:** 35 defeitos injetados; os 35 derrubaram o critério certo.

## T-042 — Site: adicionar, carrinho, CEP e junção [pendente]
- Refs: US-049, AC-153, AC-154, AC-155, AC-156
- Arquivos: apps/web/lib/api/cart.ts, apps/web/lib/api/cart.spec.ts, apps/web/lib/cart/cart-cookie.ts, apps/web/lib/cart/cart-cookie.spec.ts, apps/web/components/add-to-cart.tsx, apps/web/components/add-to-cart.spec.tsx, apps/web/components/cart-count.tsx, apps/web/components/cart-view.tsx, apps/web/components/cart-view.spec.tsx, apps/web/components/product-view.tsx, apps/web/components/site-header.tsx, apps/web/app/(store)/carrinho/page.tsx, apps/web/app/(store)/carrinho/page.spec.tsx, apps/web/app/(store)/carrinho/actions.ts
- Notas:
  - **Depende da T-038 à T-040 e da página do produto (T-030)**, que ainda espera o teste no navegador: branch local sobre a da T-030, PR só depois que ela entrar.
  - O token do visitante vive num cookie `httpOnly` (30 dias), lido e escrito só no servidor do Next (Server Actions), e vai à API no cabeçalho `X-Cart-Token`.
  - A junção acontece uma vez, na primeira página com login e cookie de visitante; depois o cookie é apagado.

## T-043 — Site: endereços na conta [pendente]
- Refs: US-050, AC-157, AC-158
- Arquivos: apps/web/lib/api/addresses.ts, apps/web/lib/api/addresses.spec.ts, apps/web/lib/address/viacep.ts, apps/web/lib/address/viacep.spec.ts, apps/web/components/address-form.tsx, apps/web/components/address-form.spec.tsx, apps/web/components/address-list.tsx, apps/web/components/address-list.spec.tsx, apps/web/app/(account)/conta/enderecos/page.tsx, apps/web/app/(account)/conta/enderecos/page.spec.tsx, apps/web/app/(account)/conta/enderecos/actions.ts, apps/web/proxy.spec.ts
- Notas:
  - **Depende da T-041.** Não depende das telas da vitrine: a área `/conta` já está na `main`.
  - O ViaCEP é chamado pelo navegador (`viacep.com.br/ws/{cep}/json/`), com prazo curto; falhou ou não achou, os campos ficam livres, com aviso.
