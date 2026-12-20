# Spec: Carrinho — visitante e conta, preço e estoque conferidos, frete por loja e endereços

> feature: carrinho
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

Primeira feature da Fase 2 (Compra) do [roadmap](../../../docs/ROADMAP.md). O comprador junta produtos de várias lojas num carrinho só e vê quanto vai pagar, com frete por loja:
- **carrinho de visitante**, guardado num cookie por 30 dias, que se junta ao da conta ao entrar;
- **leitura sempre conferida:** preço, estoque e situação de cada item são recalculados a cada vez, com avisos;
- **frete por loja**, calculado pela região do CEP e pela tabela de cada loja (feature `vendedores`);
- **endereços** salvos na conta, com o ViaCEP preenchendo rua, bairro e cidade.

Ainda não há pedido nem pagamento: reserva de estoque, idempotência e o Checkout do Asaas são a feature `checkout`; webhook, outbox e e-mails, a feature `confirmacao`.

Decisões do dono do produto (20/12/2026):
- **Divisão da Fase 2:** três features: `carrinho` (esta), `checkout` e `confirmacao`.
- **Visitante:** pode montar carrinho; ao entrar, os itens se somam ao carrinho da conta, limitados ao estoque.
- **Região do frete:** pela tabela de faixas de CEP no código, sem serviço externo. O ViaCEP só preenche o endereço.
- **Endereços:** vários na conta, com um principal.
- **Execução:** "continua": com as decisões acima, a spec segue para o código.

Base:
- [PRD](../../../docs/PRD.md): RF-CART-1 a 3, RN-1, RN-5 e RN-16;
- [spec 04](../../../docs/specs/04-carrinho-e-checkout.md): H1 a H3; [spec 02](../../../docs/specs/02-vendedores-e-onboarding.md): frete da loja;
- [API](../../../docs/API.md): `/cart`, `/shipping/quote` e `/me/addresses`;
- feature `vitrine`: a regra de "à venda" (`shared/storefront/for-sale.ts`) e a página do produto (T-030).

## Histórias

### US-044 — O visitante monta um carrinho com produtos de várias lojas

Como visitante, quero adicionar produtos ao carrinho sem criar conta, para ver quanto vou pagar antes de decidir.

#### AC-139 — Adicionar cria o carrinho e soma a mesma variante

- **Dado** um visitante sem carrinho e duas variantes à venda, de lojas diferentes
- **Quando** ele adiciona a primeira (`POST /v1/cart/items`), adiciona a segunda e adiciona a primeira de novo
- **Então** a primeira resposta cria o carrinho e traz o token dele uma única vez; as seguintes usam esse token (cabeçalho `X-Cart-Token`)
- **E** o carrinho tem dois itens, e a primeira variante soma as duas quantidades

#### AC-140 — Regras de quantidade e de disponibilidade

- **Dado** uma variante com 3 unidades livres, uma esgotada, uma de produto em rascunho e uma de loja suspensa
- **Quando** o visitante pede 4 unidades da primeira, 11 de qualquer uma, 0, ou qualquer quantidade das outras, ou passa de 50 itens diferentes
- **Então** 4 unidades respondem 422 (`OUT_OF_STOCK`) com o disponível; 0 ou mais de 10 respondem 400; esgotada, rascunho e loja suspensa respondem 422 (`VARIANT_UNAVAILABLE`); o 51º item diferente responde 422 (`CART_FULL`)
- **E** nada muda no carrinho quando a resposta é de erro

#### AC-141 — O vendedor não compra os próprios produtos

- **Dado** um vendedor logado e uma variante da loja dele
- **Quando** ele tenta adicioná-la ao carrinho
- **Então** a resposta é 422 (`OWN_PRODUCT`), como diz a RN-16
- **E** ele continua podendo comprar de outras lojas

#### AC-142 — Mudar a quantidade e tirar um item

- **Dado** um carrinho com dois itens e o carrinho de outro visitante
- **Quando** o dono muda a quantidade de um item (`PATCH /v1/cart/items/{id}`) e tira o outro (`DELETE`)
- **Então** a quantidade nova vale com as mesmas regras do AC-140, e o item tirado some
- **E** mexer num item do carrinho de outra pessoa responde 404 (`CART_ITEM_NOT_FOUND`)

### US-045 — O carrinho mostra preço e estoque de agora

Como comprador, quero ver no carrinho o preço e o estoque atuais, para não ter surpresa ao pagar.

#### AC-143 — Carrinho agrupado por loja, com totais

- **Dado** um carrinho com itens de duas lojas
- **Quando** o dono o lê (`GET /v1/cart`)
- **Então** os itens vêm agrupados por loja, cada um com foto, título, cor, tamanho, preço unitário, quantidade e total; cada loja com o subtotal, e o carrinho com o total geral
- **E** um carrinho vazio, ou um token desconhecido, responde com o carrinho vazio, sem erro

#### AC-144 — Preço que mudou, item que saiu e quantidade ajustada

- **Dado** um item cujo preço subiu desde que foi adicionado, um cujo produto foi arquivado e um com 5 unidades no carrinho e só 2 livres
- **Quando** o dono lê o carrinho
- **Então** o primeiro vem com `priceChanged` (preço antigo e novo); o segundo vem como indisponível e fica fora dos totais; o terceiro vem ajustado para 2 (`adjusted`)
- **E** o aviso de preço aparece uma vez: a leitura seguinte já considera o preço novo como o visto (ASM-046)

#### AC-145 — Carrinho de visitante esquecido é apagado

- **Dado** um carrinho de visitante sem uso há 31 dias e outro usado ontem
- **Quando** o job diário de limpeza roda
- **Então** o primeiro é apagado, com os itens, e o segundo fica
- **E** carrinho de conta nunca é apagado por esse job

### US-046 — O carrinho do visitante se junta ao da conta

Como comprador, quero que o que pus no carrinho antes de entrar continue lá depois, para não montar tudo de novo.

#### AC-146 — Juntar ao entrar

- **Dado** um carrinho de visitante com as variantes A (2) e B (1), e o carrinho da conta com A (9) e C (1), sendo que A tem 10 livres
- **Quando** a pessoa entra e o site pede a junção (`POST /v1/cart/merge`, com o token do visitante)
- **Então** o carrinho da conta fica com A (10, limitado ao estoque e ao máximo de 10), B (1) e C (1), e o de visitante é apagado
- **E** sem carrinho na conta, o de visitante passa a ser o da conta

#### AC-147 — Juntar de novo não duplica nada

- **Dado** uma junção já feita
- **Quando** o site pede a junção de novo com o mesmo token, com um token desconhecido ou sem token
- **Então** nada muda, e a resposta é o carrinho da conta
- **E** a rota exige login (sem login: 401)

### US-047 — O comprador vê o frete de cada loja

Como comprador, quero saber o frete de cada loja pelo meu CEP, para ver o total de verdade.

#### AC-148 — A região vem do CEP

- **Dado** os CEPs `01310-100` (São Paulo), `20040-002` (Rio), `30130-010` (Belo Horizonte), `40020-000` (Salvador), `70040-010` (Brasília), `69005-010` (Manaus), `80010-000` (Curitiba) e `90010-000` (Porto Alegre)
- **Quando** cada um é classificado
- **Então** as regiões são SE, SE, SE, NE, CO, N, S e S
- **E** a classificação usa as faixas de CEP dos estados, guardadas no código, sem chamar serviço externo

#### AC-149 — Frete por loja no carrinho

- **Dado** um carrinho com itens de uma loja que cobra R$ 15,90 para o Sudeste e dá frete grátis acima de R$ 200,00, e de outra sem frete configurado
- **Quando** o dono lê o carrinho com um CEP de São Paulo (`GET /v1/cart?zipCode=01310100`), com subtotal da primeira loja abaixo e depois acima de R$ 200,00
- **Então** a primeira loja vem com frete de R$ 15,90 e, acima do limite, grátis, sempre com o prazo de postagem da loja; o total geral soma os fretes
- **E** a segunda loja vem com o frete indisponível, sem entrar no total, e o carrinho avisa que ela ainda não pode ser comprada

#### AC-150 — CEP inválido

- **Dado** os CEPs `123`, `ABCDEFGH` e `00000-000`
- **Quando** o dono lê o carrinho com cada um
- **Então** os dois primeiros respondem 400 com o campo `zipCode`, e o último (fora de qualquer faixa) também
- **E** sem CEP, o carrinho vem sem frete

### US-048 — O comprador guarda os endereços na conta

Como comprador, quero salvar meus endereços, para não digitar de novo a cada compra.

#### AC-151 — Criar, editar, listar e escolher o principal

- **Dado** uma pessoa logada sem endereços
- **Quando** ela cria um endereço (`POST /v1/me/addresses`), cria um segundo, marca o segundo como principal e edita o primeiro
- **Então** o primeiro criado nasce principal; marcar o segundo desmarca o primeiro; a lista vem com o principal na frente
- **E** CEP fora de 8 dígitos, UF que não existe, número vazio ou mais de 10 endereços respondem 400 ou 422 com o campo

#### AC-152 — Endereço de outra pessoa e apagar o principal

- **Dado** duas pessoas com endereços
- **Quando** uma tenta ler, editar ou apagar o endereço da outra, e depois apaga o próprio principal
- **Então** o endereço da outra responde 404 (`ADDRESS_NOT_FOUND`)
- **E** apagar o principal promove o mais recente dos que sobraram

### US-049 — O comprador usa o carrinho no site

Como comprador, quero adicionar da página do produto e revisar tudo numa página de carrinho.

#### AC-153 — Adicionar na página do produto

- **Dado** a página de um produto à venda
- **Quando** o comprador escolhe cor e tamanho e aciona "Adicionar ao carrinho", que substitui o "Compra em breve"
- **Então** o item entra no carrinho, a página confirma, e o contador do cabeçalho mostra a nova quantidade de itens
- **E** sem cor e tamanho escolhidos o botão fica desativado; um erro da API (sem estoque, produto próprio) aparece junto ao botão

#### AC-154 — Página do carrinho

- **Dado** um carrinho com itens de duas lojas, um com preço mudado, um indisponível e um ajustado
- **Quando** o comprador abre `/carrinho`
- **Então** vê os itens agrupados por loja, com quantidade editável, botão de tirar, os três avisos e os totais
- **E** com o carrinho vazio vê um convite para voltar às compras; com a API fora do ar, um aviso com "tentar de novo"

#### AC-155 — CEP para o frete

- **Dado** a página do carrinho
- **Quando** o comprador informa o CEP
- **Então** cada loja mostra o frete e o prazo de postagem, e o total geral inclui os fretes; o CEP fica lembrado para a próxima visita
- **E** um CEP inválido mostra o erro junto ao campo, sem perder o carrinho

#### AC-156 — O carrinho do visitante se junta ao entrar

- **Dado** um visitante com itens no carrinho
- **Quando** ele entra na conta
- **Então** na próxima página o site junta o carrinho do visitante ao da conta, uma vez, e esquece o token do visitante
- **E** o token do visitante só existe num cookie `httpOnly`, nunca no JavaScript da página

### US-050 — O comprador cuida dos endereços no site

Como comprador, quero ver e editar meus endereços na minha conta.

#### AC-157 — Página de endereços com preenchimento pelo CEP

- **Dado** a página `/conta/enderecos`
- **Quando** o comprador cria, edita, apaga e escolhe o principal, e digita um CEP
- **Então** as mudanças aparecem na lista, e o CEP preenche rua, bairro, cidade e UF pelo ViaCEP
- **E** com o ViaCEP fora do ar ou o CEP desconhecido, os campos ficam livres para digitar, com um aviso

#### AC-158 — Erros junto ao campo e acesso

- **Dado** o formulário de endereço
- **Quando** a API recusa algum campo, ou alguém sem login abre a página
- **Então** o erro aparece junto ao campo e o que foi digitado continua no formulário
- **E** sem login, a página leva ao login guardando o endereço de volta

## Fora de escopo

- Reserva de estoque, pedido, idempotência, Checkout do Asaas e expiração → feature `checkout`.
- Webhook do pagamento, outbox, e-mails e teste de carga → feature `confirmacao`.
- Cupons → Fase 4 (bônus). O carrinho já deixa o lugar do desconto nos totais, sempre zero.
- Prazo de transporte e cotação real (Correios, Melhor Envio): o prazo mostrado é o de postagem da loja (ASM-047).
- Lista de desejos → Fase 4 (bônus).

## Suposições

<!-- O que estamos ASSUMINDO sem confirmação. Status: aberta | confirmada | invalidada -->

| ID | Suposição | Status | Resolução |
|---|---|---|---|
| ASM-045 | O token do carrinho de visitante é aleatório (32 bytes), guardado só como hash no banco e devolvido uma vez, na criação. O site o guarda num cookie `httpOnly` de 30 dias e o repassa à API pelo cabeçalho `X-Cart-Token`, do servidor do Next | confirmada | confirmado pelo dono do produto em 20/12/2026 |
| ASM-046 | O aviso de preço aparece uma vez: a leitura que mostra o preço novo grava esse preço como o visto pelo comprador | confirmada | confirmado pelo dono do produto em 20/12/2026 |
| ASM-047 | O prazo mostrado é o de postagem da loja (`handling_days`, "postado em até N dias úteis"); o de transporte entra com uma cotação real, depois | confirmada | confirmado pelo dono do produto em 20/12/2026 |
| ASM-048 | O frete é por loja, uma remessa por loja (RN-5), e não por item nem por peso; a tabela de cada loja (feature `vendedores`) define o valor por região e o limite de frete grátis sobre o subtotal dela | confirmada | confirmado pelo dono do produto em 20/12/2026 |
| ASM-049 | As rotas do carrinho funcionam com e sem login: com login, valem o carrinho da conta; sem login, o do token do visitante. A junção exige login | confirmada | confirmado pelo dono do produto em 20/12/2026 |

## Perguntas em aberto

<!-- O que ainda não sabemos. Status: aberta | respondida -->

| ID | Pergunta | Status | Resposta |
|---|---|---|---|
| Q-022 | Como dividir a Fase 2? | respondida | Três features: `carrinho`, `checkout` e `confirmacao` (decidido em 20/12/2026) |
| Q-023 | Quem não fez login pode montar carrinho? | respondida | Sim, com o carrinho num cookie por 30 dias, somado ao da conta ao entrar (decidido em 20/12/2026) |
| Q-024 | Como descobrir a região do frete pelo CEP? | respondida | Pela tabela de faixas de CEP dos estados, no código; o ViaCEP só preenche o endereço (decidido em 20/12/2026) |
| Q-025 | Os endereços ficam salvos na conta? | respondida | Sim, vários, com um principal (decidido em 20/12/2026) |
