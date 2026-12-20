# Spec: Vitrine — listagem, página do produto, página da loja e demonstração

> feature: vitrine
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

Quarta feature da Fase 1 do [roadmap](../../../docs/ROADMAP.md). Os produtos publicados na feature `produtos` passam a aparecer para quem visita o site, sem login:
- **listagem por categoria** (`/c/{categoria}`), com filtros, ordenação e "carregar mais";
- **página do produto**, com fotos por cor, escolha de tamanho e disponibilidade;
- **página da loja** (`/loja/{loja}`);
- **home** com as novidades e as lojas;
- **cache** das páginas, atualizado quando algo muda;
- **demonstração:** 6 lojas e 48 produtos, criados por um comando.

Duas palavras usadas em toda a spec:
- **Visível:** produto ativo (`ACTIVE`) de uma loja aprovada (`APPROVED`). Só o visível aparece para o visitante.
- **Disponível:** variante ativa com estoque maior que o reservado. Produto sem nenhuma variante disponível está **esgotado**.

Decisões do dono do produto (20/12/2026):
- **Filtros:** categoria, tamanho, faixa de preço, condição, em promoção e incluir esgotados. Cor, loja e contagens por opção ficam para a feature `busca`.
- **Home:** uma chamada curta, os produtos mais novos e as lojas.
- **Compra:** o botão aparece desativado, com "Compra em breve", até o carrinho da Fase 2.
- **Fotos da demonstração:** de banco gratuito (Unsplash ou Pexels), com autor e licença registrados e aprovação do dono.

Base:
- [PRD](../../../docs/PRD.md): RF-CAT-5 e 7, RN-2, RNF-1, RNF-2, RNF-10 e RNF-15;
- [spec 03](../../../docs/specs/03-catalogo-e-busca.md): H3 e H5; [spec 02](../../../docs/specs/02-vendedores-e-onboarding.md): página da loja;
- [API](../../../docs/API.md): `/products` e `/stores`;
- [ARCHITECTURE](../../../docs/ARCHITECTURE.md): seção 8, cache e renderização.

## Histórias

### US-032 — O visitante encontra produtos à venda

Como visitante, quero listar e filtrar os produtos à venda, para achar o que procuro sem ver o que não posso comprar.

#### AC-087 — A listagem traz só o que está à venda

- **Dado** produtos em rascunho, ativos, suspensos e arquivados, um produto ativo de loja suspensa e um produto ativo esgotado
- **Quando** um visitante sem login lista os produtos (`GET /v1/products`)
- **Então** a resposta traz só os produtos visíveis e com alguma variante disponível
- **E** cada um vem com a capa, o título, a loja, o menor preço e o preço "de" da variante mais barata, sem nenhum dado interno (estoque exato, SKU, dados da conta)

#### AC-088 — A categoria inclui as subcategorias

- **Dado** produtos em "Vestidos", que fica dentro de "Feminino", e em "Camisas", dentro de "Masculino"
- **Quando** o visitante lista a categoria "Feminino" (`category=feminino`)
- **Então** vêm os produtos de "Feminino" e de todas as subcategorias ativas, e nenhum de "Masculino"
- **E** uma categoria inexistente ou arquivada responde 404 (`CATEGORY_NOT_FOUND`)

#### AC-089 — Filtros combinados valem para a mesma variante

- **Dado** um vestido com P a R$ 80,00 em promoção e disponível, M a R$ 150,00 e disponível, e G a R$ 80,00 esgotado
- **Quando** o visitante combina tamanho, faixa de preço, condição e "em promoção"
- **Então** o vestido aparece para "P até R$ 100,00", e não aparece para "M até R$ 100,00" nem para "G até R$ 100,00"
- **E** vários tamanhos na mesma busca (`size=P,M`) trazem o produto que tem qualquer um deles

#### AC-090 — Filtro inválido é recusado com o motivo

- **Dado** um preço negativo, um preço mínimo maior que o máximo, uma condição ou ordenação desconhecida, ou um cursor adulterado
- **Quando** a listagem é pedida com esse valor
- **Então** a resposta é 400 (`VALIDATION_FAILED`), com o campo de cada erro

#### AC-091 — Ordenação

- **Dado** produtos com datas de publicação e preços diferentes, e dois com o mesmo preço
- **Quando** o visitante ordena por mais novos (o padrão), menor preço ou maior preço
- **Então** a lista segue a ordem pedida, usando o menor preço de cada produto
- **E** os empatados saem sempre na mesma ordem

#### AC-092 — "Carregar mais" não repete nem pula produtos

- **Dado** 30 produtos visíveis
- **Quando** o visitante pede a primeira página (24 produtos), um produto novo é publicado, e ele pede a próxima com o `nextCursor`
- **Então** a segunda página traz os 6 restantes, sem repetir nem pular nenhum
- **E** na última página o `nextCursor` é nulo

#### AC-093 — Incluir os esgotados

- **Dado** produtos disponíveis e esgotados numa categoria
- **Quando** o visitante liga "incluir esgotados"
- **Então** os esgotados aparecem marcados e depois de todos os disponíveis, em qualquer ordenação
- **E** a paginação continua sem repetir nem pular produtos

### US-033 — O visitante navega por uma categoria no site

Como visitante, quero abrir um departamento pelo menu, filtrar e continuar descendo a lista, para escolher com calma.

#### AC-094 — Página da categoria

- **Dado** uma categoria com produtos e subcategorias
- **Quando** o visitante abre `/c/{categoria}`
- **Então** vê o caminho da categoria, os links das subcategorias e os produtos em cartões, com a foto, o título, a loja e o preço, que aparece como "de/por" quando há promoção
- **E** cada cartão leva à página do produto

#### AC-095 — Filtros e ordenação ficam no endereço

- **Dado** a página de uma categoria
- **Quando** o visitante escolhe filtros e ordenação
- **Então** eles vão para o endereço da página, e abrir esse endereço de novo mostra a mesma seleção e os mesmos filtros marcados
- **E** os tamanhos oferecidos são os da categoria e das subcategorias; "limpar filtros" volta à categoria pura; um filtro inválido no endereço é ignorado, sem quebrar a página

#### AC-096 — Carregar mais no site

- **Dado** uma categoria com mais de 24 produtos
- **Quando** o visitante aciona "Carregar mais"
- **Então** os próximos produtos entram abaixo dos que já estavam, com os mesmos filtros, e o botão some no fim da lista
- **E** se a chamada falhar, a lista continua na tela, com um aviso e a opção de tentar de novo

#### AC-097 — Vazio, inexistente e API fora do ar são casos diferentes

- **Dado** uma categoria sem resultados para os filtros, uma categoria que não existe e a API fora do ar
- **Quando** o visitante abre cada página
- **Então** vê, na ordem: o aviso de que nada foi encontrado, com "limpar filtros"; a página 404; e um aviso de falha temporária com "tentar de novo", que não é um 404

#### AC-098 — Só a categoria pura vai para os buscadores

- **Dado** `/c/vestidos-femininos` e o mesmo endereço com filtros ou ordenação
- **Quando** um buscador lê as duas páginas
- **Então** a primeira é indexável, com título e descrição próprios
- **E** a segunda é marcada como `noindex`, com o endereço canônico da categoria pura

### US-034 — O visitante vê o produto e escolhe a variante

Como visitante, quero ver as fotos, o preço e os tamanhos que ainda existem, para decidir se quero a peça.

#### AC-099 — Detalhe do produto na API

- **Dado** um produto visível
- **Quando** o visitante o pede pela loja e pelo slug (`GET /v1/stores/{loja}/products/{produto}`)
- **Então** a resposta traz as informações, as fotos na ordem com a cor de cada uma, as variantes ativas na ordem dos tamanhos, a loja e o caminho da categoria com o guia de medidas
- **E** dois produtos com o mesmo slug em lojas diferentes são encontrados cada um na sua loja

#### AC-100 — Produto que não está à venda não existe para o visitante

- **Dado** um produto em rascunho, um suspenso, um arquivado e um ativo de loja suspensa
- **Quando** o visitante pede o detalhe ou a disponibilidade de cada um
- **Então** a resposta é 404 (`PRODUCT_NOT_FOUND`), igual à de um produto inexistente
- **E** o produto visível e esgotado responde 200, marcado como esgotado

#### AC-101 — Disponibilidade sempre fresca

- **Dado** um produto com uma variante com 10 no estoque e 10 reservados, uma com 2 livres e uma com 8 livres
- **Quando** o visitante pede a disponibilidade (`GET /v1/products/{id}/availability`)
- **Então** a primeira vem indisponível, a segunda disponível com "últimas 2", e a terceira disponível, sem dizer a quantidade
- **E** a resposta traz `Cache-Control: no-store`

#### AC-102 — Escolher cor e tamanho

- **Dado** a página de um produto com duas cores, fotos por cor e um tamanho esgotado em uma delas
- **Quando** o visitante escolhe uma cor e um tamanho
- **Então** a galeria mostra as fotos daquela cor e as que valem para todas, e o preço passa a ser o da variante escolhida
- **E** o tamanho esgotado naquela cor aparece riscado e não pode ser escolhido; com 1 ou 2 unidades, aparece "Última unidade" ou "Últimas 2 unidades"

#### AC-103 — Preço, desconto e botão de compra

- **Dado** uma variante de R$ 80,00 com preço "de" de R$ 100,00
- **Quando** o visitante abre a página do produto
- **Então** vê "de R$ 100,00 por R$ 80,00" e "20% off", com a porcentagem arredondada para baixo
- **E** o botão de compra aparece desativado, com "Compra em breve"; no produto esgotado, com "Esgotado"

#### AC-104 — Guia de medidas

- **Dado** um produto de uma categoria com guia de medidas e outro de uma categoria sem guia
- **Quando** o visitante abre as duas páginas
- **Então** a primeira tem o link "Guia de medidas", que abre a tabela numa janela que fecha com Esc e devolve o foco ao link
- **E** a segunda não mostra o link

#### AC-105 — A página em cache mostra a disponibilidade de agora

- **Dado** a página do produto em cache, com M disponível, e o M esgotado depois disso
- **Quando** o visitante abre a página
- **Então** a disponibilidade é buscada de novo na hora, e o M aparece riscado
- **E** se essa busca falhar, a página continua com os dados que já tinha, sem erro na tela

#### AC-106 — Página do produto para buscadores e links compartilhados

- **Dado** um produto visível
- **Quando** o endereço dele (`/loja/{loja}/{produto}`) é lido por um buscador ou colado numa conversa
- **Então** a página tem título com o produto e a loja, descrição, endereço canônico e a capa como imagem de compartilhamento
- **E** um produto que não está à venda responde com a página 404

### US-035 — O visitante conhece a loja

Como visitante, quero ver quem vende e o que mais a loja tem, para confiar e comprar mais de uma peça dela.

#### AC-107 — Perfil público da loja na API

- **Dado** uma loja aprovada, uma em análise, uma rejeitada e uma suspensa
- **Quando** o visitante pede cada uma (`GET /v1/stores/{loja}`)
- **Então** a aprovada traz nome, slug, bio, Instagram e a data de entrada, e as outras respondem 404 (`SELLER_NOT_FOUND`)
- **E** a resposta nunca traz documento, chave Pix, titular, comissão, e-mail nem a conta dona

#### AC-108 — Página da loja

- **Dado** uma loja aprovada com produtos
- **Quando** o visitante abre `/loja/{loja}`
- **Então** vê o nome, a bio, o Instagram e os produtos dela, com os mesmos filtros, ordenação e "Carregar mais" da categoria
- **E** a loja sem produtos à venda mostra um aviso, e a loja que não está aprovada responde com a página 404

#### AC-109 — Mais desta loja

- **Dado** a página de um produto de uma loja com outros produtos disponíveis
- **Quando** o visitante chega ao fim da página
- **Então** vê até 4 outros produtos da mesma loja, os mais novos, sem o produto que já está aberto
- **E** se não houver outros, a seção não aparece

### US-036 — A home apresenta a Vitrine

Como visitante, quero ver novidades e lojas já na primeira tela, para entender o que é a Vitrine e começar a navegar.

#### AC-110 — Lojas com produtos à venda

- **Dado** uma loja aprovada com produtos à venda, uma aprovada sem nenhum e uma suspensa
- **Quando** o visitante lista as lojas (`GET /v1/stores`)
- **Então** vem só a primeira, com nome, slug, bio e a quantidade de produtos à venda

#### AC-111 — Home com novidades e lojas

- **Dado** produtos e lojas à venda
- **Quando** o visitante abre a home
- **Então** vê a chamada da Vitrine, os 8 produtos mais novos e as lojas, com links para as páginas deles
- **E** com a API fora do ar, ou sem produtos, a home abre só com a chamada, sem erro

### US-037 — O que muda na loja aparece logo no site

Como vendedor, quero que o preço novo e o produto publicado apareçam logo no site, para não vender com informação velha.

#### AC-112 — Mudança no catálogo avisa o site

- **Dado** um produto visível em cache
- **Quando** o vendedor publica, edita, troca a grade ou as fotos ou arquiva, quando o admin suspende ou reativa o produto ou a loja, ou quando uma categoria muda
- **Então** a API avisa o site do que mudou, e a próxima visita já mostra o dado novo
- **E** uma escrita recusada (400, 412 ou 422) não gera aviso

#### AC-113 — Só a API pode limpar o cache

- **Dado** o endereço do site que recebe os avisos (`POST /api/revalidate`)
- **Quando** chega um pedido sem o segredo, com o segredo errado ou com uma etiqueta desconhecida
- **Então** a resposta é 401 para o segredo e 400 para a etiqueta, e nada é limpo
- **E** com o segredo certo, só as páginas daquela etiqueta são atualizadas

#### AC-114 — O site fora do ar não atrapalha o vendedor

- **Dado** o site fora do ar, ou a API sem o endereço e o segredo dele configurados
- **Quando** o vendedor grava uma mudança
- **Então** a gravação funciona normalmente; com o site fora do ar, o aviso é tentado de novo pela fila
- **E** mesmo que o aviso se perca, nenhuma página fica mais de 5 minutos desatualizada

#### AC-115 — O estoque só avisa quando muda o que se vê

- **Dado** um produto com 10 unidades
- **Quando** o estoque vai de 10 para 7, depois para 0 e depois para 5
- **Então** só a segunda e a terceira mudança avisam o site, porque o produto esgota e volta a ficar disponível

### US-038 — A demonstração abre com lojas e produtos de verdade

Como dona da Vitrine, quero um comando que monte lojas e produtos realistas, para quem abre o portfólio ver um marketplace funcionando.

#### AC-116 — O comando cria a demonstração

- **Dado** um banco com as categorias iniciais e o Storage configurado
- **Quando** alguém roda o seed da demonstração (`pnpm db:seed:demo`)
- **Então** existem 6 lojas aprovadas e 48 produtos publicados, 8 por loja, com grade, estoque e até 4 fotos cada
- **E** entre eles há produtos em promoção, usados, esgotados, com mais de uma cor e de todos os tipos de tamanho

#### AC-117 — Rodar de novo não duplica nem desfaz

- **Dado** a demonstração criada, com um produto editado e outro arquivado depois
- **Quando** o comando roda de novo
- **Então** nada é duplicado, e as duas mudanças continuam como estavam

#### AC-118 — Sem Storage, nada pela metade

- **Dado** o Storage sem configuração, ou falhando no meio do envio das fotos
- **Quando** o comando roda
- **Então** sem configuração, ele para antes de gravar qualquer coisa e diz o que falta
- **E** com a falha no meio, nenhum produto fica publicado sem foto, o comando termina com erro e a próxima rodada completa o que faltou

#### AC-119 — Toda foto tem origem e licença

- **Dado** a lista de fotos da demonstração
- **Quando** ela é conferida
- **Então** cada foto tem o autor, o endereço de origem, a licença e o texto alternativo
- **E** uma foto sem um desses dados impede o comando de rodar

## Fora de escopo

- Busca textual, `/busca`, autocomplete, filtro por cor e por loja na categoria e contagens por opção → feature `busca`.
- "Você também pode gostar" → feature `busca`, que já compara categoria e preço.
- Adicionar ao carrinho, frete por CEP na página do produto e reserva de estoque → Fase 2.
- Ordenar por mais vendidos e número de vendas da loja → depois da Fase 2, quando houver vendas.
- Avaliações e notas, do produto e da loja → Fase 4 (bônus).
- Logo e banner da loja → Fase 4. Aqui, a loja aparece com a inicial do nome.
- Sitemap, dados estruturados (JSON-LD) e imagem de compartilhamento desenhada → Fase 5 (bônus).
- Login de demonstração com 1 clique → Entrega do portfólio. As lojas do seed não têm uma conta que alguém possa usar para entrar.
- Deploy do site e da API → feature `ci-e-deploy`.

## Suposições

<!-- O que estamos ASSUMINDO sem confirmação. Status: aberta | confirmada | invalidada -->

| ID | Suposição | Status | Resolução |
|---|---|---|---|
| ASM-033 | O endereço do produto é `/loja/{loja}/{produto}`, porque o slug só é único dentro da loja. A API segue o mesmo desenho (`/stores/{loja}/products/{produto}`), no lugar do `/products/{slug}` previsto no API.md | confirmada | confirmado pelo dono do produto em 20/12/2026 |
| ASM-034 | Um produto numa categoria arquivada continua na página da loja, na home e no próprio endereço, mas some das listagens por categoria (completa a ASM-023) | confirmada | confirmado pelo dono do produto em 20/12/2026 |
| ASM-035 | O visitante nunca vê a quantidade exata em estoque: só "disponível", "última unidade", "últimas 2 unidades" ou "esgotado" | confirmada | confirmado pelo dono do produto em 20/12/2026 |
| ASM-036 | O cartão mostra o menor preço do produto, mesmo quando o filtro de tamanho casou com uma variante mais cara; a página do produto mostra o preço de cada variante | confirmada | confirmado pelo dono do produto em 20/12/2026 |
| ASM-037 | A descrição aparece como texto puro, com as quebras de linha e sem markdown (fecha o que a ASM-025 deixou em aberto) | confirmada | confirmado pelo dono do produto em 20/12/2026 |
| ASM-038 | O aviso ao site sai pela fila logo depois da gravação, e não pelo outbox, que só chega na Fase 2. Se a API cair entre os dois, a validade de 5 minutos da página corrige | confirmada | confirmado pelo dono do produto em 20/12/2026 |
| ASM-039 | As fotos da demonstração não ficam no repositório, que cresceria dezenas de MB. Ele guarda a lista (origem, autor, licença), e o comando baixa, reduz e envia ao Storage. Damos preferência a fotos sem rosto reconhecível | confirmada | confirmado pelo dono do produto em 20/12/2026 |

## Perguntas em aberto

<!-- O que ainda não sabemos. Status: aberta | respondida -->

| ID | Pergunta | Status | Resposta |
|---|---|---|---|
| Q-014 | Quais filtros a listagem tem já nesta feature? | respondida | Os essenciais: categoria, tamanho, faixa de preço, condição, em promoção e incluir esgotados. Cor, loja e contagens ficam para a `busca` (decidido em 20/12/2026) |
| Q-015 | O que a home mostra? | respondida | Uma chamada curta, os produtos mais novos e as lojas (decidido em 20/12/2026) |
| Q-016 | O que aparece no lugar de "Adicionar ao carrinho" até a Fase 2? | respondida | O botão desativado, com "Compra em breve" (decidido em 20/12/2026) |
| Q-017 | De onde vêm as fotos da demonstração? | respondida | De banco gratuito (Unsplash ou Pexels), com autor e licença registrados e aprovação do dono (decidido em 20/12/2026) |
