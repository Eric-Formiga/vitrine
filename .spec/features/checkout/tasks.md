# Tasks: Checkout — pedido, reserva de estoque, idempotência, Checkout do Asaas e expiração

> feature: checkout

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

## T-044 — Pedido e reserva na API: conferências, sub-pedidos e Checkout do Asaas [concluida]
- Refs: US-051, AC-159, AC-160, AC-161, AC-165
- Arquivos: apps/api/prisma/schema.prisma, apps/api/prisma/migrations, apps/api/src/app.module.ts, apps/api/src/modules/checkout/checkout.module.ts, apps/api/src/modules/checkout/domain/order.ts, apps/api/src/modules/checkout/domain/order.spec.ts, apps/api/src/modules/checkout/domain/checkout-errors.ts, apps/api/src/modules/checkout/application/order.repository.ts, apps/api/src/modules/checkout/application/start-checkout.use-case.ts, apps/api/src/modules/checkout/infra/prisma-order.repository.ts, apps/api/src/modules/checkout/http/checkout.dto.ts, apps/api/src/modules/checkout/http/checkout.controller.ts, apps/api/test/support/checkout-test-kit.ts, apps/api/test/checkout-start.e2e-spec.ts, packages/api-client/openapi.json, packages/api-client/src/schema.d.ts, docs/API.md, docs/DATA_MODEL.md
- Notas:
  - **Primeira tarefa.** Migração com `orders` (número de uma sequência, `VT-000001`), `seller_orders`, `order_items`, `stock_reservations`, `payments` e `idempotency_keys`, como no DATA_MODEL, com os `CHECK`s de valores e situações. A T-045 e a T-046 usam as tabelas que nascem aqui.
  - Numa transação: lê o carrinho (feature `carrinho`), confere tudo (AC-160) com a mesma regra pura de leitura (`reviewCart`), reserva cada variante com `UPDATE ... SET reserved = reserved + q WHERE stock - reserved >= q` (zero linhas = `OUT_OF_STOCK`) e cria pedido, sub-pedidos, itens e reservas.
  - Depois do commit, cria o Checkout pela porta `PaymentGateway` (Pix e cartão, referência = id do pedido, validade = reserva) e grava o `payments`.
  - O carrinho é lido pelo que o módulo `cart` exporta, sem importar a infra dele (ADR-0002). O frete vem da mesma regra (`quoteShipping`).
  - **Passa pelo revisor:** dinheiro e estoque.
  - Feito assim (Backend, revisado):
    - A reserva é um `UPDATE` por variante, em ordem de `variant_id` (sem deadlock entre dois carrinhos), que exige na mesma linha travada: estoque livre, preço igual ao congelado, variante na grade, produto ativo e loja aprovada (fragmentos de `for-sale.ts`). Zero linhas: `explainFailedReservation` (pura) diz se foi fora de venda, preço ou estoque. Uma falha desfaz o pedido inteiro.
    - **Bloqueio do Revisor, corrigido:** a primeira versão conferia preço e "à venda" só antes da transação. Os testes agora mudam o banco entre a leitura e a reserva (preço, produto arquivado e suspenso, loja suspensa, estoque).
    - Comissão em inteiros, com meio centavo para cima, sem comissão no frete; o frete vai ao Asaas como item, e o total é o mesmo do pedido. O DATA_MODEL dizia "Math.round (half-even)", o que se contradiz; ficou o meio centavo para cima.
    - `SITE_URL` passou a ser obrigatória em produção (a API não sobe sem ela).
    - **Prova por mutação:** 34 defeitos injetados, 34 pegos (dois reforços de teste no caminho e um trecho de código morto removido).

## T-045 — Idempotência e pedido pendente reaproveitado [concluida]
- Refs: AC-162, AC-163
- Arquivos: apps/api/src/modules/checkout/checkout.module.ts, apps/api/src/modules/checkout/domain/idempotency.ts, apps/api/src/modules/checkout/domain/idempotency.spec.ts, apps/api/src/modules/checkout/application/order.repository.ts, apps/api/src/modules/checkout/application/start-checkout.use-case.ts, apps/api/src/modules/checkout/infra/prisma-order.repository.ts, apps/api/src/modules/checkout/http/checkout.controller.ts, apps/api/test/checkout-idempotency.e2e-spec.ts, docs/API.md
- Notas:
  - **Depende da T-044.**
  - Chave por pessoa: `(user_id, key)`, com o SHA-256 do corpo e a resposta de sucesso (ASM-053), por 24 horas. A chave é reservada numa linha antes do trabalho (`INSERT ... ON CONFLICT DO NOTHING`); um segundo pedido com a mesma chave em andamento espera a resposta do primeiro ou recebe a guardada.
  - Pedido pendente igual: a "impressão" do carrinho (variantes e quantidades) e o endereço; dentro do prazo, devolve o mesmo pedido e o mesmo link.
  - Feito assim (Backend, revisado):
    - A chave é reservada por `INSERT ... ON CONFLICT DO NOTHING` antes do trabalho; a repetição em andamento espera até 15 s pela resposta guardada (ou 409); recusa ou falha soltam a chave; um trabalho parado há mais de 2 min pode ser retomado por um `UPDATE` condicional.
    - A impressão (`orders.fingerprint`) leva variante, quantidade, **preço atual** e o endereço por conteúdo: quem viu o preço cair não reaproveita o pedido com o preço antigo. O reaproveitamento também responde 201.
    - A migração foi renomeada para depois da `create_notifications`, que entrou antes na `main` (sugestão do Revisor).
    - **Prova por mutação:** 21 defeitos injetados, 21 pegos (dois reforços de teste no caminho).

## T-046 — Falha do Asaas, situação do pedido e a porta completa [concluida]
- Refs: AC-164, US-052, AC-166
- Arquivos: apps/api/src/modules/payments/application/payment-gateway.port.ts, apps/api/src/modules/payments/infra/asaas/asaas.gateway.ts, apps/api/test/support/asaas-sandbox.ts, apps/api/src/modules/checkout/checkout.module.ts, apps/api/src/modules/checkout/application/start-checkout.use-case.ts, apps/api/src/modules/checkout/application/order-status.use-case.ts, apps/api/src/modules/checkout/infra/prisma-order.repository.ts, apps/api/src/modules/checkout/http/checkout.dto.ts, apps/api/src/modules/checkout/http/checkout.controller.ts, apps/api/test/checkout-status.e2e-spec.ts, packages/api-client/openapi.json, packages/api-client/src/schema.d.ts, docs/API.md
- Notas:
  - **Depende da T-044.**
  - Falha ao criar o Checkout: na mesma requisição, libera as reservas e marca `PAYMENT_FAILED` (uma transação), e responde 502.
  - Sugestão do Revisor (T-044): se gravar o `payments` falhar depois de criar o Checkout, fica um Checkout sem registro. Feito: cancela pelo id e falha o pedido (a API do Asaas não procura Checkout pela referência, ASM-054).
  - Sugestões do Revisor (T-045), nos mesmos arquivos: (1) a retomada da chave não tem dono: um `claim_id` na linha, conferido no `complete` e no `release`, evita que a primeira requisição, ainda viva, solte a chave retomada pela segunda; (2) não reaproveitar um pedido pendente a poucos segundos de vencer (folga de 2 min).
  - Porta: `cancelCheckout` (para a falha e a expiração). Sem `findCheckoutByReference`: a API do Asaas não lista nem consulta Checkout (ASM-054). A gravação do sandbox espera a chave.
  - Feito assim (Backend, revisado): a falha libera as reservas (em ordem de `variant_id`, a mesma da reserva) e marca `PAYMENT_FAILED` numa transação, com `UPDATE` condicional (o pago nunca é desfeito); `GET /v1/checkout/{orderId}/status` só do dono (404 igual para o de outra pessoa), `no-store`, com o link só enquanto vale; `claim_id` na chave de idempotência e folga de 2 min no reaproveitamento. **Prova por mutação:** 21 defeitos, 21 pegos.

## T-047 — Expiração das reservas [concluida]
- Refs: US-053, AC-167, AC-168
- Arquivos: apps/api/src/modules/checkout/checkout.module.ts, apps/api/src/modules/checkout/application/expire-orders.use-case.ts, apps/api/src/modules/checkout/application/order.repository.ts, apps/api/src/modules/checkout/infra/prisma-order.repository.ts, apps/api/test/checkout-expiration.e2e-spec.ts
- Notas:
  - **Depende da T-046** (o cancelamento do Checkout na porta).
  - Fila `checkout.expire-orders`, a cada minuto: pedidos `PENDING_PAYMENT` ou `PAYMENT_FAILED` com a reserva vencida. Cada um numa transação: `UPDATE orders ... WHERE id = ? AND status IN (...)`; quem perder a corrida não faz nada (AC-168). Libera as reservas (`reserved -= q`, `RELEASED`).
  - Sugestão do Revisor (T-044): liberar as reservas travando as variantes na mesma ordem de id da reserva, para não haver deadlock com um checkout em andamento.
  - Sugestão do Revisor (T-045): quando o carrinho muda, o pedido pendente antigo da mesma pessoa segura o estoque até vencer (com 1 unidade, ela recebe OUT_OF_STOCK pela própria reserva). Liberar o pendente anterior da mesma pessoa ao criar um pedido novo.
  - Sugestão do Revisor (T-046): travar na mesma ordem do `releaseReservations` (pedido, reservas, variantes por id).
  - A outbox já existe (T-049): ao expirar, gravar o `OrderExpired` com `appendOrderEvent(tx, 'OrderExpired', orderId)` na mesma transação e, depois do commit, `OutboxRelay.wake()`. Arquivos a mais: os de `apps/api/src/shared/outbox`, só para usar.
  - O cancelamento no Asaas vai num job próprio (`checkout.cancel-checkout`), com as novas tentativas da fila: a falha do Asaas não segura a expiração.
  - Feito assim (Backend, revisado duas vezes):
    - `checkout.expire-orders` (cron de minuto) expira um pedido por transação: trava o pedido, `UPDATE` condicional em `PENDING_PAYMENT`/`PAYMENT_FAILED` vencido (o pago nunca expira, AC-168), solta as reservas `ACTIVE` por id, grava `OrderExpired` só se soltou alguma (o `PAYMENT_FAILED` da T-046 expira em silêncio) e acorda o relay. O Checkout é cancelado em `checkout.cancel-checkout` (5 tentativas, espera dobrando).
    - Pedido novo substitui o pendente anterior da mesma pessoa, na mesma transação e sem e-mail; a conferência de estoque conta o que ela já segura (com 1 unidade, ela recebia OUT_OF_STOCK pela própria reserva). Quem decide é o `UPDATE` condicional, depois de soltar as reservas antigas.
    - **Revisor, 2 ajustes antes do merge:** travar as variantes soltas e reservadas numa passada só, em ordem de id (havia risco de deadlock 40P01), e não mandar "pagamento não concluído" do pedido que o Asaas já tinha falhado. Os testes que mexem em prazos sobem com `RUN_WORKER=false`, para o cron não expirar pedidos no meio.
    - **Prova por mutação:** 27 defeitos, 27 pegos (mais 3 equivalentes descartados).

## T-048 — Site: checkout e confirmação [pendente]
- Refs: US-054, AC-169, AC-170, AC-171
- Arquivos: apps/web/lib/api/checkout.ts, apps/web/lib/api/checkout.spec.ts, apps/web/components/checkout-view.tsx, apps/web/components/checkout-view.spec.tsx, apps/web/components/order-status.tsx, apps/web/components/order-status.spec.tsx, apps/web/app/(store)/checkout/page.tsx, apps/web/app/(store)/checkout/page.spec.tsx, apps/web/app/(store)/checkout/actions.ts, apps/web/app/(store)/checkout/confirmacao/page.tsx, apps/web/app/(store)/checkout/confirmacao/page.spec.tsx, apps/web/proxy.ts, apps/web/proxy.spec.ts
- Notas:
  - **Depende da T-044 à T-046 e das telas do carrinho (T-042)**: entra na branch de integração das telas.
  - A chave de idempotência nasce quando a página abre (um UUID num campo oculto) e só muda depois de uma resposta: o clique repetido usa a mesma (AC-170).
  - `/checkout` exige login (`proxy.ts`). A confirmação consulta a situação pelo servidor do site, sem cache, com o IP do visitante.
