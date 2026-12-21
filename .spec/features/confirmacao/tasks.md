# Tasks: Confirmação — webhook do pagamento, outbox, e-mails e concorrência

> feature: confirmacao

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

## T-049 — Outbox e relay [concluida]
- Refs: US-057, AC-176, AC-177
- Arquivos: apps/api/prisma/schema.prisma, apps/api/prisma/migrations, apps/api/src/app.module.ts, apps/api/src/shared/outbox/outbox.module.ts, apps/api/src/shared/outbox/outbox.ts, apps/api/src/shared/outbox/outbox-relay.ts, apps/api/src/shared/queue/job-queue.port.ts, apps/api/src/shared/queue/pg-boss.job-queue.ts, apps/api/test/outbox-relay.e2e-spec.ts
- Notas:
  - Feita antes da T-047, que passa a gravar o `OrderExpired` por `appendOrderEvent` (nota na T-047 do checkout).
  - `outbox_events` como no DATA_MODEL. `appendEvent(tx, evento)` recebe a transação de quem grava: o evento nasce junto com a mudança.
  - Relay: `SELECT ... FOR UPDATE SKIP LOCKED LIMIT 100 ORDER BY created_at`, publica na fila `events.<tipo>` do pg-boss com o id do evento como `singletonKey`, marca `published_at`. Roda pelo cron do pg-boss a cada 10 s e é acordado depois de cada gravação.
  - Feito assim:
    - O id do job do pg-boss é o próprio id do evento (`send(..., { id })`), no lugar do `singletonKey`: uma publicação repetida não cria outro job, sem depender da política da fila.
    - O cron do pg-boss vai de minuto em minuto, então as rodadas de 10 s são um `setInterval` (só com `RUN_WORKER`), mais o `wake()` depois de cada gravação.
    - O relay para na primeira falha da rodada: o evento seguinte não sai antes do que falhou (ordem por pedido).
    - **Prova por mutação:** 4 defeitos injetados (sem trava, segue depois da falha, job sem o id do evento, não marca publicado); os 4 pegos.
    - Sugestões do Revisor aceitas: uma rodada por vez no mesmo processo (o tick e o `wake` não se atropelam: sem isso, um evento posterior poderia sair antes de um que falhou), o intervalo limpo antes de o pg-boss parar, o AC-176 alinhado ao payload (só o id do pedido) e a migração renomeada (tinha o mesmo prefixo da `add_claim_id`). Mais 1 defeito (sem a trava da rodada): pego. Os consumidores não dependem da ordem: o pg-boss não consome em ordem. Tirar só o `SKIP LOCKED`, deixando o `FOR UPDATE`, é equivalente: o segundo relay espera e relê as linhas já publicadas.

## T-050 — Webhook: pedido pago e cartão recusado [concluida]
- Refs: US-055, AC-172, AC-173, AC-174
- Arquivos: apps/api/src/modules/payments/application/payment-events.ts, apps/api/src/modules/checkout/application/payment-confirmation.repository.ts, apps/api/src/modules/checkout/infra/prisma-payment-confirmation.repository.ts, apps/api/test/support/admin-test-kit.ts, apps/api/src/modules/payments/application/record-asaas-event.use-case.ts, apps/api/src/modules/payments/payments.module.ts, apps/api/src/modules/checkout/checkout.module.ts, apps/api/src/modules/checkout/domain/business-days.ts, apps/api/src/modules/checkout/domain/business-days.spec.ts, apps/api/src/modules/checkout/application/confirm-payment.use-case.ts, apps/api/src/modules/checkout/application/order.repository.ts, apps/api/src/modules/checkout/infra/prisma-order.repository.ts, apps/api/test/support/asaas-webhook-kit.ts, apps/api/test/checkout-payment.e2e-spec.ts
- Notas:
  - **Depende da T-049.** **Passa pelo revisor:** dinheiro e estoque.
  - O webhook continua só registrando e reconsultando; o pagamento reconsultado vai para um caso de uso do checkout por uma porta (`PaymentListener`), para `payments` não depender de `checkout` (ADR-0002).
  - Numa transação: `UPDATE orders SET status = 'PAID' WHERE id = ? AND status IN ('PENDING_PAYMENT','PAYMENT_FAILED')`; quem perder a corrida não faz nada. Baixa o estoque, confirma as reservas, esvazia o carrinho, grava `OrderPaid`.
  - Valor diferente do total do pedido: não marca, loga alerta.
  - Feito assim:
    - O webhook publica o pagamento reconsultado em `PaymentEvents` (registro de inscrições do módulo `payments`); o checkout se inscreve. Assim `payments` não importa `checkout`, e um ouvinte que falha deixa o aviso sem `processed_at`: o reenvio do Asaas tenta de novo.
    - O repositório da confirmação fica num arquivo próprio (`prisma-payment-confirmation.repository.ts`), para não disputar com a T-047, que mexia no `prisma-order.repository.ts` ao mesmo tempo.
    - Sem reserva `ACTIVE` (o ponto do Revisor na T-046) ou pedido expirado: não marca como pago (`late`); o reembolso é da T-051.
    - O carrinho perde só as variantes compradas: o que a pessoa pôs depois, em outra aba, fica.
    - O `RECEIVED` depois do `CONFIRMED` (cartão) só avança a situação do pagamento; uma reconsulta atrasada não a faz voltar.
    - **Prova por mutação:** 6 defeitos injetados (sem conferir o valor, paga sem reserva ativa, não baixa o estoque, esvazia o carrinho todo, pagamento volta de situação, sem `OrderPaid`); os 6 pegos.
    - Revisor: aprovado, sem bloqueios. Ajustes dele: o AC-172 dizia sub-pedido `PAID`, que o enum não tem (é `AWAITING_SHIPMENT`); o `RECEIVED` mantém a data da confirmação original.
  - Ponto do Revisor (T-046): há dois `PAYMENT_FAILED`. O da T-046 (o Asaas falhou ao criar) já soltou as reservas; o do cartão recusado (AC-174) as mantém. Se um pagamento chegar para um pedido sem reserva `ACTIVE`, não marcar como pago (venderia sem estoque): tratar como o Pix tardio (reembolso, T-051). Travar na ordem pedido, reservas, variantes por id.

## T-051 — Reembolso do Pix tardio [concluida]
- Refs: US-056, AC-175
- Arquivos: apps/api/src/modules/checkout/application/confirm-payment.use-case.ts, apps/api/src/modules/checkout/application/refund-late-payment.use-case.ts, apps/api/src/modules/checkout/checkout.module.ts, apps/api/src/modules/checkout/infra/prisma-order.repository.ts, apps/api/test/checkout-late-payment.e2e-spec.ts
- Notas:
  - **Depende da T-050.** **Passa pelo revisor:** dinheiro.
  - Sugestão do Revisor (T-052): o e-mail do Pix devolvido lê o valor e a data do pagamento de novo a cada tentativa; se mudarem, o corpo muda com a mesma `Idempotency-Key` e o Resend recusa (409) por 24 horas. Congelar o valor e a data no evento `LatePaymentRefunded` (ou numa linha própria) e ler de lá. De quebra, mover o comentário do AC-179 para cima do `EMAIL_RETRY` em `send-order-emails.use-case.ts`.
  - Sugestão do Revisor (T-050): o pagamento com valor diferente do total (`amount-mismatch`) hoje só gera alerta no log; o comprador pagou e o dinheiro não entra em nenhum fluxo. Mandar também para o reembolso.
  - O estorno vai num job (`checkout.refund-late-payment`), com as tentativas da fila: o webhook responde rápido e o Asaas pode demorar a liberar o estorno (visto no spike).
  - Feito assim (Backend, revisado):
    - Pagamento `late` (expirado ou sem reserva ativa) e `amount-mismatch` enfileiram o estorno, com um id de job estável por cobrança (avisos repetidos não criam dois). O job reconsulta: só estorna cobrança paga, do pedido certo, e só o que falta; grava `payments` REFUNDED com valor, data e motivo, uma vez, e o `LatePaymentRefunded` na mesma transação. 6 tentativas; esgotadas, alerta no log (`WorkOptions.onExhausted`).
    - O e-mail lê o valor, a data e o motivo gravados: o corpo é igual a cada tentativa.
    - Estorno esperando autorização no Asaas conta como feito, com alerta no log para autorizar no painel; pedido sem linha em `payments` (dupla falha da T-046) estorna com alerta, sem registro nem e-mail.
    - **Prova por mutação:** 19 defeitos, 19 pegos.
    - Correção depois do merge (achado do Revisor): um segundo pagamento de um pedido já pago, por outra cobrança, era tratado como aviso repetido e o dinheiro ficava retido. Agora vira `duplicate` e é estornado pela mesma fila (motivo `DUPLICATE_PAYMENT`), sem tocar a linha do pagamento que valeu. 1 defeito injetado, pego.

## T-052 — E-mails do pedido [concluida]
- Refs: US-058, AC-178, AC-179, AC-180
- Arquivos: turbo.json, packages/emails/tsconfig.build.json, packages/emails/src/items.tsx, packages/emails/src/order-paid-buyer.tsx, apps/api/src/shared/outbox/order-events.ts, apps/api/src/shared/queue/job-queue.port.ts, apps/api/src/shared/queue/pg-boss.job-queue.ts, apps/api/src/modules/notifications/application/notification.repository.ts, apps/api/src/modules/notifications/infra/mailers.spec.ts, apps/api/prisma/schema.prisma, apps/api/prisma/migrations, packages/emails/package.json, packages/emails/tsconfig.json, packages/emails/src/index.ts, packages/emails/src/layout.tsx, packages/emails/src/order-paid-buyer.tsx, packages/emails/src/order-paid-seller.tsx, packages/emails/src/order-expired.tsx, packages/emails/src/late-payment-refunded.tsx, packages/emails/src/format.ts, packages/emails/src/emails.spec.tsx, apps/api/package.json, apps/api/src/app.module.ts, apps/api/src/shared/config/env.ts, apps/api/src/modules/notifications/notifications.module.ts, apps/api/src/modules/notifications/application/mailer.port.ts, apps/api/src/modules/notifications/application/send-order-emails.use-case.ts, apps/api/src/modules/notifications/infra/resend.mailer.ts, apps/api/src/modules/notifications/infra/console.mailer.ts, apps/api/src/modules/notifications/infra/prisma-notification.repository.ts, apps/api/test/notifications.e2e-spec.ts, .env.example, pnpm-lock.yaml, vitest.config.ts
- Notas:
  - **Depende da T-049** (os eventos chegam pela fila); os modelos podem começar antes.
  - Tabela `notifications` com a chave única da AC-179. O trabalhador lê o pedido do banco pelo id do evento (o evento leva só ids).
  - `RESEND_API_KEY` e `EMAIL_FROM` no `.env.example`, com marcador; nunca no repositório.
  - Feito assim:
    - Parte 1 (Frontend, #64): os modelos em `packages/emails`. Parte 2: o envio na API.
    - O pacote ganhou um build (`tsc` para `dist`, imports com `.js`): o Node da API em produção não roda `.tsx`. O Vitest usa o código-fonte pela condição `development` do `exports`, e o `typecheck` do Turborepo passou a construir os pacotes antes.
    - O contrato dos eventos (`shared/outbox/order-events.ts`: fila `events.<tipo>`, mensagem só com ids) nasce aqui; a outbox (T-049) publica nele.
    - As novas tentativas ficam na própria fila do pg-boss (`retryLimit` 5, espera de 30 s que dobra a cada vez). A porta `JobQueue.work` ganhou essas opções.
    - O Resend é chamado por `fetch`, sem SDK. O log do `ConsoleMailer` leva só o assunto e o destinatário mascarado.
    - Limite conhecido: dois trabalhadores com o mesmo evento no mesmo instante podem mandar o mesmo e-mail duas vezes, porque a chave não segura uma trava durante o envio (seria I/O externo dentro de transação). O `singletonKey` do relay (T-049) evita o evento em dobro na fila.
    - **Prova por mutação:** 5 defeitos injetados (sem idempotência, lojas sem e-mail, nunca marca enviado, fila sem novas tentativas, sempre o log); os 5 pegos.
    - **Revisor, 2 bloqueios corrigidos:** (1) a chave guardava o e-mail em texto, para sempre, furando a exclusão da LGPD: agora leva o SHA-256 do destinatário; (2) a API importava o `dist` do pacote, que só nasce no build: `dev`, `build`, `typecheck` e os scripts de seed da API constroem o pacote antes.
    - Sugestões aceitas: a chave (em hash) vai também ao Resend como `Idempotency-Key`, o que fecha o limite acima por 24 horas; comprador excluído não derruba os e-mails das lojas; fila que já existe recebe as opções novas (`updateQueue`); produção sem `RESEND_API_KEY` avisa na subida.
    - Mais 3 defeitos injetados nas correções; os 3 pegos.

## T-053 — Corrida pelo último item e script do k6 [concluida]
- Refs: US-059, AC-181
- Arquivos: apps/api/test/checkout-race.e2e-spec.ts, tests/load/checkout-last-item.js, tests/load/README.md
- Notas:
  - **Depende da T-044.** Pode rodar em paralelo com as outras.
  - 50 compradores com tokens do Clerk de teste, `Promise.all` de verdade, conexões suficientes no pool.
  - Feito assim:
    - O teste envia `Idempotency-Key` desde já, para continuar valendo quando a T-045 exigir a chave.
    - **Prova por mutação:** sem a condição de estoque no `UPDATE`, 4 das 50 compras viraram 500: o `CHECK (reserved <= stock)` do banco barrou a venda dupla como última defesa, e o teste caiu (ele exige 1 × 201 e 49 × 409).
    - O k6 (200 usuários) fica para rodar à mão; o teste confere que o script existe com os 200 usuários e a rota.

## T-054 — Pedido pago na confirmação [em-andamento]
- Refs: US-060, AC-182
- Arquivos: apps/api/src/modules/checkout/application/order-status.use-case.ts, apps/api/src/modules/checkout/http/checkout.dto.ts, apps/api/src/modules/checkout/infra/prisma-order.repository.ts, apps/api/test/checkout-status.e2e-spec.ts, packages/api-client/openapi.json, packages/api-client/src/schema.d.ts, apps/web/components/order-status.tsx, apps/web/components/order-status.spec.tsx
- Notas:
  - **Depende da T-050 e da T-048.** A parte do site entra na branch de integração das telas.
  - Feito assim: a parte da API entra pela `main`; a tela (`order-status.tsx`) entra na branch de integração das telas, com o teste no navegador. **Prova por mutação** na API: 2 defeitos (sub-pedidos antes de pagar, sem o prazo), os 2 pegos.
