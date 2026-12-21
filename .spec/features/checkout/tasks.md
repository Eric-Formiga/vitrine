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

## T-044 — Pedido e reserva na API: conferências, sub-pedidos e Checkout do Asaas [pendente]
- Refs: US-051, AC-159, AC-160, AC-161, AC-165
- Arquivos: apps/api/prisma/schema.prisma, apps/api/prisma/migrations, apps/api/src/app.module.ts, apps/api/src/modules/checkout/checkout.module.ts, apps/api/src/modules/checkout/domain/order.ts, apps/api/src/modules/checkout/domain/order.spec.ts, apps/api/src/modules/checkout/domain/checkout-errors.ts, apps/api/src/modules/checkout/application/order.repository.ts, apps/api/src/modules/checkout/application/start-checkout.use-case.ts, apps/api/src/modules/checkout/infra/prisma-order.repository.ts, apps/api/src/modules/checkout/http/checkout.dto.ts, apps/api/src/modules/checkout/http/checkout.controller.ts, apps/api/test/support/checkout-test-kit.ts, apps/api/test/checkout-start.e2e-spec.ts, packages/api-client/openapi.json, packages/api-client/src/schema.d.ts, docs/API.md, docs/DATA_MODEL.md
- Notas:
  - **Primeira tarefa.** Migração com `orders` (número de uma sequência, `VT-000001`), `seller_orders`, `order_items`, `stock_reservations`, `payments` e `idempotency_keys`, como no DATA_MODEL, com os `CHECK`s de valores e situações. A T-045 e a T-046 usam as tabelas que nascem aqui.
  - Numa transação: lê o carrinho (feature `carrinho`), confere tudo (AC-160) com a mesma regra pura de leitura (`reviewCart`), reserva cada variante com `UPDATE ... SET reserved = reserved + q WHERE stock - reserved >= q` (zero linhas = `OUT_OF_STOCK`) e cria pedido, sub-pedidos, itens e reservas.
  - Depois do commit, cria o Checkout pela porta `PaymentGateway` (Pix e cartão, referência = id do pedido, validade = reserva) e grava o `payments`.
  - O carrinho é lido pelo que o módulo `cart` exporta, sem importar a infra dele (ADR-0002). O frete vem da mesma regra (`quoteShipping`).
  - **Passa pelo revisor:** dinheiro e estoque.

## T-045 — Idempotência e pedido pendente reaproveitado [pendente]
- Refs: AC-162, AC-163
- Arquivos: apps/api/src/modules/checkout/checkout.module.ts, apps/api/src/modules/checkout/domain/idempotency.ts, apps/api/src/modules/checkout/domain/idempotency.spec.ts, apps/api/src/modules/checkout/application/order.repository.ts, apps/api/src/modules/checkout/application/start-checkout.use-case.ts, apps/api/src/modules/checkout/infra/prisma-order.repository.ts, apps/api/src/modules/checkout/http/checkout.controller.ts, apps/api/test/checkout-idempotency.e2e-spec.ts, docs/API.md
- Notas:
  - **Depende da T-044.**
  - Chave por pessoa: `(user_id, key)`, com o SHA-256 do corpo e a resposta de sucesso (ASM-053), por 24 horas. A chave é reservada numa linha antes do trabalho (`INSERT ... ON CONFLICT DO NOTHING`); um segundo pedido com a mesma chave em andamento espera a resposta do primeiro ou recebe a guardada.
  - Pedido pendente igual: a "impressão" do carrinho (variantes e quantidades) e o endereço; dentro do prazo, devolve o mesmo pedido e o mesmo link.

## T-046 — Falha do Asaas, situação do pedido e a porta completa [pendente]
- Refs: AC-164, US-052, AC-166
- Arquivos: apps/api/src/modules/payments/application/payment-gateway.port.ts, apps/api/src/modules/payments/infra/asaas/asaas.gateway.ts, apps/api/test/support/asaas-sandbox.ts, apps/api/src/modules/checkout/checkout.module.ts, apps/api/src/modules/checkout/application/start-checkout.use-case.ts, apps/api/src/modules/checkout/application/order-status.use-case.ts, apps/api/src/modules/checkout/infra/prisma-order.repository.ts, apps/api/src/modules/checkout/http/checkout.dto.ts, apps/api/src/modules/checkout/http/checkout.controller.ts, apps/api/test/checkout-status.e2e-spec.ts, packages/api-client/openapi.json, packages/api-client/src/schema.d.ts, docs/API.md
- Notas:
  - **Depende da T-044.**
  - Falha ao criar o Checkout: na mesma requisição, libera as reservas e marca `PAYMENT_FAILED` (uma transação), e responde 502.
  - Porta: `findCheckoutByReference` (para não criar dois numa repetição) e `cancelCheckout` (para a expiração). O adaptador do Asaas ganha os dois; a gravação do sandbox espera a chave (ASM-054).

## T-047 — Expiração das reservas [pendente]
- Refs: US-053, AC-167, AC-168
- Arquivos: apps/api/src/modules/checkout/checkout.module.ts, apps/api/src/modules/checkout/application/expire-orders.use-case.ts, apps/api/src/modules/checkout/application/order.repository.ts, apps/api/src/modules/checkout/infra/prisma-order.repository.ts, apps/api/test/checkout-expiration.e2e-spec.ts
- Notas:
  - **Depende da T-046** (o cancelamento do Checkout na porta).
  - Fila `checkout.expire-orders`, a cada minuto: pedidos `PENDING_PAYMENT` ou `PAYMENT_FAILED` com a reserva vencida. Cada um numa transação: `UPDATE orders ... WHERE id = ? AND status IN (...)`; quem perder a corrida não faz nada (AC-168). Libera as reservas (`reserved -= q`, `RELEASED`).
  - O cancelamento no Asaas vai num job próprio (`checkout.cancel-checkout`), com as novas tentativas da fila: a falha do Asaas não segura a expiração.

## T-048 — Site: checkout e confirmação [pendente]
- Refs: US-054, AC-169, AC-170, AC-171
- Arquivos: apps/web/lib/api/checkout.ts, apps/web/lib/api/checkout.spec.ts, apps/web/components/checkout-view.tsx, apps/web/components/checkout-view.spec.tsx, apps/web/components/order-status.tsx, apps/web/components/order-status.spec.tsx, apps/web/app/(store)/checkout/page.tsx, apps/web/app/(store)/checkout/page.spec.tsx, apps/web/app/(store)/checkout/actions.ts, apps/web/app/(store)/checkout/confirmacao/page.tsx, apps/web/app/(store)/checkout/confirmacao/page.spec.tsx, apps/web/proxy.ts, apps/web/proxy.spec.ts
- Notas:
  - **Depende da T-044 à T-046 e das telas do carrinho (T-042)**: entra na branch de integração das telas.
  - A chave de idempotência nasce quando a página abre (um UUID num campo oculto) e só muda depois de uma resposta: o clique repetido usa a mesma (AC-170).
  - `/checkout` exige login (`proxy.ts`). A confirmação consulta a situação pelo servidor do site, sem cache, com o IP do visitante.
