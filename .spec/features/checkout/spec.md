# Spec: Checkout — pedido, reserva de estoque, idempotência, Checkout do Asaas e expiração

> feature: checkout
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

Segunda feature da Fase 2 (Compra). O comprador logado transforma o carrinho num pedido e vai pagar na página do Asaas:
- **pedido** com um sub-pedido por loja, preços, frete e endereço congelados (RN-5, RN-7);
- **reserva de estoque** por 15 minutos, sem vender o que não existe, mesmo com muita gente comprando o último item (RN-6, RNF-4);
- **idempotência:** clicar duas vezes, ou a rede repetir o pedido, nunca gera duas cobranças;
- **Checkout hospedado do Asaas**, com Pix e cartão: o cartão nunca passa pela Vitrine (RNF-6, ADR-0011);
- **expiração:** reserva vencida sem pagamento libera o estoque e cancela o Checkout.

A confirmação do pagamento (webhook), o carrinho esvaziado, os e-mails, o reembolso do Pix pago depois da expiração e o teste de carga são a feature `confirmacao`.

Decisões do dono do produto (20/12/2026):
- **Loja sem frete configurado:** o checkout recusa e explica qual loja, pedindo para tirar os itens dela.
- **Pedido pendente igual:** apertar "Pagar" de novo com o mesmo carrinho devolve o mesmo pedido e o mesmo link, sem reservar de novo.
- **Número do pedido:** sequencial e legível, `VT-000123`.
- **Pix pago depois da expiração:** reembolso automático (feature `confirmacao`).

Base:
- [PRD](../../../docs/PRD.md): RF-CHK-1 a 5, RN-2, RN-3, RN-5, RN-6, RN-7 e RN-16, RNF-4 e RNF-6;
- [spec 04](../../../docs/specs/04-carrinho-e-checkout.md): H4 a H7; [ADR-0011](../../../docs/adr/0011-asaas-subcontas-e-transferencias.md);
- [DATA_MODEL](../../../docs/DATA_MODEL.md): `orders`, `seller_orders`, `order_items`, `stock_reservations`, `payments` e `idempotency_keys`;
- features `carrinho` (leitura conferida, frete, endereços) e `spike-asaas` (porta `PaymentGateway`, `createCheckout`).

## Histórias

### US-051 — O comprador transforma o carrinho num pedido

Como comprador, quero fechar a compra de várias lojas de uma vez, com o estoque garantido enquanto pago.

#### AC-159 — Criar o pedido e reservar o estoque

- **Dado** um comprador logado, com um endereço e um carrinho com itens de duas lojas que têm frete
- **Quando** ele inicia o pagamento (`POST /v1/checkout`, com o endereço e o cabeçalho `Idempotency-Key`)
- **Então** nasce um pedido `PENDING_PAYMENT` com número `VT-000001`, um sub-pedido por loja (com o subtotal, o frete e a comissão da loja congelada), os itens com título, variante, foto e preço congelados, e o endereço copiado no pedido
- **E** o estoque de cada item fica reservado por 15 minutos, e a resposta traz o número, o endereço da página de pagamento e quando a reserva vence

#### AC-160 — Conferências antes de cobrar

- **Dado** um carrinho vazio, um com o preço mudado desde a última leitura, um com mais unidades do que há livres, um com um item que saiu de venda, um com uma loja sem frete, e um endereço de outra pessoa
- **Quando** o comprador inicia o pagamento com cada um
- **Então** as respostas são, na ordem: 422 (`CART_EMPTY`); 409 (`PRICE_CHANGED`, com os itens e os preços novos); 409 (`OUT_OF_STOCK`, com o disponível); 409 (`ITEM_UNAVAILABLE`); 422 (`SHIPPING_UNAVAILABLE`, com a loja); e 404 (`ADDRESS_NOT_FOUND`)
- **E** em nenhum desses casos o pedido nasce ou o estoque é reservado

#### AC-161 — Sem vender o que não existe

- **Dado** uma variante com 1 unidade livre no carrinho de duas pessoas
- **Quando** as duas iniciam o pagamento ao mesmo tempo
- **Então** exatamente uma recebe 201 e a outra 409 (`OUT_OF_STOCK`)
- **E** a variante termina com 1 reservada, nunca 2

#### AC-162 — A mesma chave nunca cobra duas vezes

- **Dado** um pagamento iniciado com a chave `abc`
- **Quando** o mesmo pedido chega de novo com a chave `abc` e o mesmo corpo, com `abc` e outro corpo, ou sem chave
- **Então** a repetição devolve a mesma resposta, sem criar outro pedido nem outra reserva; o corpo diferente responde 422 (`IDEMPOTENCY_CONFLICT`); a falta da chave responde 400
- **E** a chave vale por 24 horas e é de cada pessoa: a mesma chave de outra pessoa não se mistura

#### AC-163 — Pedido pendente igual é reaproveitado

- **Dado** um pedido `PENDING_PAYMENT` ainda dentro dos 15 minutos
- **Quando** o comprador inicia o pagamento de novo, com outra chave e o mesmo carrinho e endereço
- **Então** a resposta é o mesmo pedido e o mesmo endereço de pagamento, sem reservar de novo
- **E** com o carrinho ou o endereço diferentes, nasce outro pedido

#### AC-164 — Falha ao criar o pagamento no Asaas

- **Dado** o Asaas fora do ar no momento de criar a página de pagamento
- **Quando** o comprador inicia o pagamento
- **Então** a resposta é 502 (`PAYMENT_PROVIDER_UNAVAILABLE`), o pedido fica `PAYMENT_FAILED` e as reservas são liberadas
- **E** uma nova tentativa, com outra chave, cria outro pedido normalmente

#### AC-165 — Quem pode comprar

- **Dado** alguém sem login, e um vendedor com um item da própria loja no carrinho
- **Quando** cada um inicia o pagamento
- **Então** sem login a resposta é 401; o vendedor recebe 422 (`OWN_PRODUCT`), como diz a RN-16
- **E** o Checkout do Asaas é criado com Pix e cartão, a referência do pedido e a validade da reserva

### US-052 — O comprador acompanha o pedido

Como comprador, quero saber em que pé está o pagamento depois de voltar do Asaas.

#### AC-166 — Situação do pedido

- **Dado** um pedido do comprador e um pedido de outra pessoa
- **Quando** ele consulta a situação (`GET /v1/checkout/{orderId}/status`)
- **Então** a resposta traz a situação (`PENDING_PAYMENT`, `PAID`, `PAYMENT_FAILED` ou `EXPIRED`; depois de pago, também `COMPLETED` ou `CANCELED`), o número, quando a reserva vence e o endereço de pagamento enquanto ele valer
- **E** o pedido de outra pessoa responde 404 (`ORDER_NOT_FOUND`)

### US-053 — A reserva vencida devolve o estoque

Como dona da Vitrine, quero que a reserva que venceu sem pagamento volte para a vitrine, para não travar estoque à toa.

#### AC-167 — Expirar o pedido não pago

- **Dado** um pedido `PENDING_PAYMENT` cuja reserva venceu há 1 minuto, e outro ainda dentro do prazo
- **Quando** o job de expiração roda
- **Então** o primeiro fica `EXPIRED`, as reservas dele são liberadas (o reservado da variante volta) e o Checkout é cancelado no Asaas
- **E** o segundo não muda; se o Asaas falhar ao cancelar, o pedido expira mesmo assim, e o cancelamento é tentado de novo pela fila

#### AC-168 — Pagamento e expiração ao mesmo tempo

- **Dado** um pedido que já foi marcado como pago
- **Quando** a expiração roda para ele
- **Então** nada muda: o pedido continua pago e as reservas continuam
- **E** o pedido já expirado também não é expirado de novo

### US-054 — O comprador paga pelo site

Como comprador, quero revisar tudo numa página só e ir pagar com um clique.

#### AC-169 — Página do checkout

- **Dado** um comprador logado com itens no carrinho
- **Quando** ele abre `/checkout`
- **Então** escolhe o endereço (ou cadastra um), vê o frete e o prazo de cada loja, os itens por loja e o total, e "Pagar" leva à página do Asaas
- **E** sem login, a página leva ao login guardando o endereço de volta; com o carrinho vazio, mostra o convite para voltar às compras

#### AC-170 — Recusas do checkout na tela

- **Dado** a página do checkout
- **Quando** a API recusa com preço mudado, sem estoque, item fora de venda ou loja sem frete
- **Então** a página mostra o aviso junto aos itens afetados, com a revisão atualizada, sem levar ao Asaas
- **E** um clique repetido em "Pagar" nunca gera dois pedidos (a mesma chave de idempotência até a resposta)

#### AC-171 — Página de confirmação

- **Dado** o comprador de volta do Asaas
- **Quando** ele abre `/checkout/confirmacao?pedido={id}`
- **Então** vê o número do pedido e a situação, consultada de novo a cada 2 segundos por até 60 segundos, com o tempo que falta da reserva enquanto ela estiver pendente
- **E** pago, falhou ou expirou aparecem com a mensagem e o próximo passo de cada um

## Fora de escopo

- Webhook do pagamento, pedido pago, carrinho esvaziado, e-mails, reembolso do Pix tardio, outbox e teste de carga k6 → feature `confirmacao`.
- Cupons → Fase 4 (bônus). O pedido já tem os campos de desconto, sempre zero.
- Página "Meus pedidos" e sub-pedidos do vendedor → Fase 3.
- Repasse às lojas → Fase 3.

## Suposições

<!-- O que estamos ASSUMINDO sem confirmação. Status: aberta | confirmada | invalidada -->

| ID | Suposição | Status | Resolução |
|---|---|---|---|
| ASM-050 | "Preço mudado" é comparado com o preço que o carrinho mostrou por último (`price_seen_cents`): se algum difere, o checkout recusa com 409 e a próxima leitura do carrinho mostra o aviso | confirmada | pré-aprovado pelo dono do produto em 20/12/2026 |
| ASM-051 | O número do pedido vem de uma sequência do Postgres; uma transação desfeita pode deixar um número pulado, o que é aceitável | confirmada | pré-aprovado pelo dono do produto em 20/12/2026 |
| ASM-052 | A comissão congelada no sub-pedido é a efetiva da loja naquele momento (a própria ou a padrão, RN-3), sobre o subtotal dos itens; o frete não é comissionado | confirmada | pré-aprovado pelo dono do produto em 20/12/2026 |
| ASM-053 | A chave de idempotência guarda só a resposta de sucesso (201). Uma recusa (409, 422) não fica guardada: a mesma chave pode tentar de novo depois que o comprador corrigir o carrinho | confirmada | pré-aprovado pelo dono do produto em 20/12/2026 |
| ASM-054 | Cancelar o Checkout entra na porta `PaymentGateway`, provado com o gateway falso; a gravação contra o sandbox do Asaas entra quando a chave estiver no `.env`. A API do Asaas não lista nem consulta Checkout: não há como procurá-lo pelo pedido, então a falha ao gravar o pagamento cancela o Checkout pelo id, e o caso de o processo cair entre criar e gravar fica para o webhook, que acha o pedido pela referência | confirmada | revisto em 21/12/2026 (T-046), dentro da pré-aprovação do dono do produto |
| ASM-055 | Iniciar o pagamento não esvazia o carrinho: ele só é esvaziado quando o pagamento é confirmado (feature `confirmacao`). Se o pedido expirar, os itens continuam lá | confirmada | pré-aprovado pelo dono do produto em 20/12/2026 |

## Perguntas em aberto

<!-- O que ainda não sabemos. Status: aberta | respondida -->

| ID | Pergunta | Status | Resposta |
|---|---|---|---|
| Q-026 | O que fazer com a loja sem frete no checkout? | respondida | Recusar e explicar qual loja, pedindo para tirar os itens dela (decidido em 20/12/2026) |
| Q-027 | Pagar de novo com um pedido pendente igual? | respondida | Reaproveitar o pedido e o link, sem reservar de novo (decidido em 20/12/2026) |
| Q-028 | Como numerar os pedidos? | respondida | Sequencial e legível, `VT-000123` (decidido em 20/12/2026) |
| Q-029 | Pix pago depois que a reserva expirou? | respondida | Reembolso automático e e-mail explicando, na feature `confirmacao` (decidido em 20/12/2026) |
