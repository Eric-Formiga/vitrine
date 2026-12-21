# Spec: Confirmação — webhook do pagamento, outbox, e-mails e concorrência

> feature: confirmacao
> status: rascunho

<!--
  Como ler este arquivo (o formato é verificado por `onp-spec audit`):
  - US-xxx = história de usuário · AC-xxx = critério de aceite
    ASM-xxx = suposição · Q-xxx = pergunta em aberto
    São códigos de rastreio: ligam a especificação às tarefas e aos testes.
  - Toda história de usuário precisa de pelo menos um critério de aceite.
  - Todo critério de aceite precisa de Dado/Quando/Então completos.
  - Os códigos são únicos no projeto inteiro (nunca reutilize um número).
  - Suposições e Perguntas em aberto são OBRIGATÓRIAS: se não há nenhuma,
    escreva "Nenhuma." — mas desconfie: quase toda feature esconde uma.
-->

## Contexto

Terceira e última feature da Fase 2 (Compra). Fecha a compra:
- o aviso do Asaas marca o pedido como pago, baixa o estoque e esvazia o carrinho;
- o Pix pago depois da expiração é reembolsado sozinho;
- o fato "pedido pago" vai para a outbox e vira e-mails para o comprador e para cada loja.

Com ela, a Fase 2 fica pronta: uma compra de duas lojas, paga no sandbox do Asaas, gera os sub-pedidos e os e-mails.

O que já existe (feature `spike-asaas`): `POST /v1/webhooks/asaas` confere o token em tempo constante, registra cada aviso uma vez só (`asaas_events`) e reconsulta o estado na API do Asaas. Esta feature faz o webhook reagir ao pagamento.

Decisões do dono do produto (20/12/2026):
- **Pix pago depois da expiração:** reembolso automático e integral, com e-mail explicando.
- **E-mails:** Resend, com a conta dele. A chave vai direto no `.env`.

Base:
- [PRD](../../../docs/PRD.md): RF-CHK-5, RF-PAY-1, RN-8 e RNF-5;
- specs [04](../../../docs/specs/04-carrinho-e-checkout.md) (H5 a H7 e testes obrigatórios), [05](../../../docs/specs/05-pagamentos-e-repasses.md) e [09](../../../docs/specs/09-notificacoes.md);
- [ADR-0011](../../../docs/adr/0011-asaas-subcontas-e-transferencias.md) e [ADR-0012](../../../docs/adr/0012-repasse-por-pix-sem-subcontas.md);
- feature `checkout` (pedido, reservas, `payments`, expiração).

## Histórias

### US-055 — O pagamento confirmado vira pedido pago

Como comprador, quero que o pedido seja confirmado assim que eu pagar, sem depender de eu voltar ao site.

#### AC-172 — Pedido pago pelo aviso do Asaas

- **Dado** um pedido `PENDING_PAYMENT` com duas lojas e o Checkout criado
- **Quando** chega o aviso `PAYMENT_CONFIRMED` (cartão) ou `PAYMENT_RECEIVED` (Pix) e a reconsulta na API do Asaas confirma o pagamento, com o pedido na referência
- **Então** o pedido fica `PAID` com `paid_at`, o `payments` fica com o id do pagamento, a forma, o valor líquido e a situação; cada sub-pedido fica `AWAITING_SHIPMENT` (aguardando o envio) com o prazo de 3 dias úteis (RN-8)
- **E** as reservas ficam `COMMITTED`, o estoque de cada variante baixa (`stock -= q` e `reserved -= q`) e o carrinho do comprador é esvaziado

#### AC-173 — Aviso repetido, fora de ordem ou mentiroso

- **Dado** um pedido já pago
- **Quando** o mesmo aviso chega de novo, um aviso antigo chega depois do novo, ou chega um aviso de pagamento que a reconsulta não confirma
- **Então** nada muda: o estoque baixa uma vez só e o pedido não volta de situação
- **E** o aviso de um pagamento de valor diferente do pedido não marca nada como pago e fica registrado com um alerta no log

#### AC-174 — Cartão recusado

- **Dado** um pedido `PENDING_PAYMENT` dentro do prazo da reserva
- **Quando** chega um aviso de cartão recusado e a reconsulta confirma a recusa
- **Então** o pedido fica `PAYMENT_FAILED`, com as reservas mantidas até o prazo, e a página de confirmação mostra "tentar de novo" com o mesmo link de pagamento
- **E** um pagamento confirmado depois disso, ainda no prazo, marca o pedido como pago normalmente

### US-056 — O Pix atrasado é devolvido

Como comprador, quero meu dinheiro de volta se eu pagar depois que a reserva venceu, sem precisar pedir.

#### AC-175 — Reembolso do Pix tardio

- **Dado** um pedido `EXPIRED`, com as reservas já liberadas
- **Quando** chega o aviso de pagamento recebido e a reconsulta confirma
- **Então** o pagamento é estornado por inteiro no Asaas, o `payments` fica `REFUNDED` com o valor estornado, e o pedido continua `EXPIRED`, sem baixar estoque
- **E** o fato `LatePaymentRefunded` vai para a outbox; se o Asaas recusar o estorno, a fila tenta de novo e, esgotadas as tentativas, o caso aparece no log com um alerta

### US-057 — Os fatos saem uma vez, nem que o servidor caia

Como dona da Vitrine, quero que nenhum aviso de pedido pago se perca, mesmo se o processo cair no meio.

#### AC-176 — Outbox na mesma transação

- **Dado** um pedido sendo marcado como pago
- **Quando** a transação grava a mudança, ou falha no meio
- **Então** o evento `OrderPaid` (com o id do pedido; quem o recebe lê as lojas do banco) é gravado em `outbox_events` na mesma transação: se a transação falhar, não há evento; se der certo, há exatamente um
- **E** o mesmo vale para `OrderExpired` (na expiração) e para `LatePaymentRefunded`

#### AC-177 — Relay da outbox

- **Dado** eventos não publicados na outbox
- **Quando** o relay roda (a cada 10 segundos e logo depois de cada gravação)
- **Então** cada evento vira um job na fila do pg-boss, na ordem em que foi gravado, e fica `published_at`
- **E** dois relays ao mesmo tempo não publicam o mesmo evento duas vezes (`FOR UPDATE SKIP LOCKED`); se a fila falhar, o evento fica para a próxima rodada, com as tentativas contadas

### US-058 — Comprador e lojas recebem os e-mails

Como comprador, quero o resumo do pedido por e-mail; como lojista, quero saber da venda e do prazo de envio.

#### AC-178 — E-mails do pedido pago

- **Dado** um evento `OrderPaid` de um pedido com duas lojas
- **Quando** o trabalhador das notificações o processa
- **Então** sai 1 e-mail para o comprador (pedido confirmado, com o resumo por loja) e 1 para cada loja (nova venda, com os itens dela e o prazo de envio), com valores em reais e datas no horário de Brasília
- **E** todo e-mail tem a versão em texto, o link para o pedido no site e o rodapé da Vitrine

#### AC-179 — E-mail não sai duas vezes

- **Dado** um evento `OrderPaid` processado duas vezes (o relay é *at-least-once*)
- **Quando** o trabalhador roda de novo
- **Então** nenhum e-mail sai em dobro: a chave `notification:{evento}:{modelo}:{destinatário}` é gravada antes do envio
- **E** uma falha do Resend é tentada de novo pela fila, até 5 vezes, com espera crescente

#### AC-180 — Pagamento não concluído e Pix devolvido

- **Dado** os eventos `OrderExpired` e `LatePaymentRefunded`
- **Quando** o trabalhador os processa
- **Então** o comprador recebe "pagamento não concluído" (com o link para refazer o carrinho) e "seu Pix foi devolvido" (com o valor e o motivo)
- **E** sem a chave do Resend (desenvolvimento e testes), os e-mails vão para o log pelo `ConsoleMailer`, e a API sobe normalmente

### US-059 — Sem vender o que não existe, com muita gente

Como dona da Vitrine, quero a prova de que o último item nunca é vendido duas vezes.

#### AC-181 — Corrida pelo último item

- **Dado** uma variante com 1 unidade e 50 compradores com ela no carrinho
- **Quando** os 50 iniciam o pagamento ao mesmo tempo
- **Então** exatamente 1 pedido nasce e 49 respostas são 409 (`OUT_OF_STOCK`), com 1 reservada no fim
- **E** o script do k6 (`tests/load/checkout-last-item.js`, 200 usuários virtuais) está no repositório, com o modo de rodar no README dos testes de carga

### US-060 — O comprador vê o pedido pago

Como comprador, quero ver na confirmação o que comprei de cada loja e quando chega.

#### AC-182 — Confirmação do pedido pago

- **Dado** um pedido pago com duas lojas
- **Quando** o comprador consulta a situação (`GET /v1/checkout/{orderId}/status`) ou abre a página de confirmação
- **Então** a resposta e a página mostram, além da situação, os sub-pedidos por loja com os itens, o frete e o prazo de envio
- **E** o carrinho aparece vazio no site

## Fora de escopo

- Repasse às lojas, comissão no livro-razão e painel financeiro → Fase 3.
- "Meus pedidos", despacho, rastreio e entrega → Fase 3.
- Os demais e-mails do catálogo da spec 09 → com as features deles.
- Chargeback e reembolso parcial → Fase 3.
- A gravação real no sandbox do Asaas (cartão de teste e Pix simulado) é a prova final da Fase 2, feita quando a chave estiver no `.env`.

## Suposições

<!-- O que estamos ASSUMINDO sem confirmação. Status: aberta | confirmada | invalidada -->

| ID | Suposição | Status | Resolução |
|---|---|---|---|
| ASM-056 | O pedido é achado pela referência do pagamento (`externalReference` = id do pedido) que a reconsulta devolve, nunca pelo conteúdo do aviso | confirmada | pré-aprovado pelo dono do produto em 20/12/2026 |
| ASM-057 | "3 dias úteis" conta de segunda a sexta, a partir do dia seguinte ao pagamento, no horário de Brasília, e vence às 23h59; feriados ficam de fora por enquanto | confirmada | pré-aprovado pelo dono do produto em 20/12/2026 |
| ASM-058 | Os modelos de e-mail ficam num pacote `packages/emails` com React Email, como diz a spec 09, e a pré-visualização é pelo `email dev` | confirmada | pré-aprovado pelo dono do produto em 20/12/2026 |
| ASM-059 | O remetente é `Vitrine <pedidos@...>` vindo de `EMAIL_FROM` no `.env`; sem domínio próprio, vale o remetente de testes do Resend, que só entrega para o e-mail da conta | confirmada | pré-aprovado pelo dono do produto em 20/12/2026 |
| ASM-060 | O teste de 50 compras simultâneas roda na suíte (Vitest, Postgres real); o k6 com 200 usuários é rodado à mão contra a API local, e o resultado vai no README dos testes de carga | confirmada | pré-aprovado pelo dono do produto em 20/12/2026 |

## Perguntas em aberto

<!-- O que ainda não sabemos. Status: aberta | respondida -->

| ID | Pergunta | Status | Resposta |
|---|---|---|---|
| Q-030 | Pix pago depois que a reserva expirou? | respondida | Reembolso automático e integral, com e-mail explicando (decidido em 20/12/2026) |
| Q-031 | Qual serviço de e-mail? | respondida | Resend, com a conta do dono; a chave vai no `.env` (decidido em 20/12/2026) |
