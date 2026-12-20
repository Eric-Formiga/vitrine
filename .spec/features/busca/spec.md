# Spec: Busca — texto tolerante, cor e loja, contagens e sugestões

> feature: busca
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

Quinta e última feature da Fase 1 do [roadmap](../../../docs/ROADMAP.md). A vitrine já lista por categoria; aqui o visitante passa a **procurar**:
- **busca por texto** (`/busca?q=`), que entende acentos, plurais e erros de digitação;
- **filtro por cor e por loja**, que a vitrine deixou para cá;
- **contagens** em cada opção dos filtros ("M (12)"), na busca e na categoria;
- **sugestões** na caixa de busca do cabeçalho, enquanto a pessoa digita.

Decisões do dono do produto (20/12/2026):
- **Sugestões:** até 6 produtos e algumas categorias.
- **Contagens:** na busca e na categoria, considerando os outros filtros marcados.
- **Cor:** uma paleta base de 12 cores, calculada pelo código da cor que o vendedor já escolhe; o nome escrito por ele continua na página do produto.
- **Onde busca:** título (pesa mais), categoria e nome da loja, e descrição (pesa menos).
- **Execução:** "faz tudo": com as decisões acima, a spec segue direto para o código.

Base:
- [PRD](../../../docs/PRD.md): RF-CAT-5 e RF-CAT-6, RNF-1 e RNF-10;
- [spec 03](../../../docs/specs/03-catalogo-e-busca.md): H3 (filtros e facetas), H4 (busca textual) e "Implementação da busca";
- [DATA_MODEL](../../../docs/DATA_MODEL.md): `search_vector` e os índices GIN;
- feature `vitrine`: `GET /v1/products`, o cursor por posição e as telas de listagem (T-029 a T-031).

## Histórias

### US-039 — O visitante encontra produtos pelo que escreve

Como visitante, quero digitar o que procuro do meu jeito, com ou sem acento e até errado, para achar a peça sem saber o nome exato.

#### AC-120 — Acentos, maiúsculas, plurais e ordem das palavras

- **Dado** os produtos "Calça Jeans Reta", "Camisa de Linho Off-White" e "Camisas Polo"
- **Quando** o visitante busca "calca", "CAMISA LINHO", "linho camisa" ou "camisas" (`GET /v1/products?q=`)
- **Então** "calca" traz a calça; "CAMISA LINHO" e "linho camisa" trazem a camisa de linho; "camisas" traz as duas camisas
- **E** um termo com todas as palavras presentes vem antes de um que só tem parte delas

#### AC-121 — Título pesa mais que categoria e loja, que pesam mais que a descrição

- **Dado** um produto com "linho" no título, um da categoria "Linho" e um com "linho" só na descrição, e os produtos da loja "Ateliê Aurora"
- **Quando** o visitante busca "linho" e "atelie"
- **Então** em "linho", vem primeiro o do título, depois o da categoria e por último o da descrição
- **E** "atelie" traz os produtos da loja Ateliê Aurora, mesmo sem a palavra no título

#### AC-122 — Erro de digitação ainda encontra

- **Dado** os produtos "Camisa de Linho" e "Vestido Midi"
- **Quando** o visitante busca "camsia" ou "vestdo", que não casam com nenhuma palavra
- **Então** vêm os produtos com título parecido (a camisa e o vestido), depois dos que casam de verdade, se houver
- **E** os parecidos só entram quando os que casam de verdade são menos de 5

#### AC-123 — A busca respeita o que está à venda, os filtros e as ordenações

- **Dado** produtos que casam com o termo: um visível, um em rascunho, um de loja suspensa, um esgotado e um em outra categoria
- **Quando** o visitante busca, combina o termo com categoria, tamanho e preço, e troca a ordenação
- **Então** só o visível aparece (o esgotado, só com "incluir esgotados"), os filtros valem como na vitrine e a ordenação padrão com termo é a relevância
- **E** pedir a relevância sem termo responde 400 (`VALIDATION_FAILED`)

#### AC-124 — Termo estranho não quebra nada

- **Dado** termos com aspas, `&`, `|`, `!`, `:*`, parênteses, só espaços ou com mais de 100 caracteres
- **Quando** o visitante busca cada um
- **Então** nenhum responde 500: o termo só com espaços é tratado como sem termo, e o de mais de 100 caracteres responde 400 com o campo `q`
- **E** os sinais são tratados como texto comum, nunca como operadores da busca

#### AC-125 — "Carregar mais" na ordem de relevância

- **Dado** 30 produtos que casam com o termo, vários com a mesma relevância
- **Quando** o visitante percorre as páginas com o `nextCursor`, na ordem de relevância
- **Então** os 30 aparecem uma vez cada, sem repetir nem pular
- **E** um cursor de relevância usado com outro termo responde 400

### US-040 — O visitante filtra por cor e por loja e vê quantos produtos há em cada opção

Como visitante, quero filtrar por cor e por loja e saber quantas peças cada filtro traz, para não clicar em opções vazias.

#### AC-126 — Paleta base de cores

- **Dado** variantes com as cores `#1A1A1A` ("Ônix"), `#3B3B3B` ("Grafite"), `#F5F5F0` ("Off-white"), `#1E3A8A` ("Marinho"), `#7F1D1D` ("Vinho") e `#D2B48C` ("Areia")
- **Quando** cada uma é classificada na paleta base
- **Então** elas caem em preto, cinza, branco, azul, vermelho e bege, respectivamente
- **E** a paleta tem 12 cores fixas, cada uma com nome e uma amostra: preto, branco, cinza, bege, marrom, vermelho, rosa, laranja, amarelo, verde, azul e roxo

#### AC-127 — Filtrar por cor e por loja

- **Dado** produtos de duas lojas, em várias cores
- **Quando** o visitante filtra `color=preto,azul` e `seller=loja-ana,loja-bruno`
- **Então** vêm os produtos com alguma variante disponível de uma dessas cores, de uma dessas lojas
- **E** a cor vale para a mesma variante que o tamanho, o preço e a promoção; cor ou loja desconhecida no filtro responde 400

#### AC-128 — Contagens que consideram os outros filtros

- **Dado** uma categoria com produtos em vários tamanhos, cores, lojas e condições
- **Quando** o visitante pede a listagem com as contagens (`facets=true`) e com o tamanho M marcado
- **Então** a resposta traz, para tamanho, cor, loja e condição, cada opção com a quantidade de produtos que a listagem teria ao marcá-la
- **E** a contagem de tamanho ignora o próprio tamanho marcado; as outras consideram o M; uma opção marcada aparece mesmo com zero

#### AC-129 — As contagens só vêm quando pedidas

- **Dado** a listagem com e sem `facets=true`
- **Quando** o visitante pede a primeira página e o "carregar mais"
- **Então** sem `facets=true` a resposta não traz as contagens
- **E** com `facets=true` elas vêm só na primeira página; o "carregar mais" não as recalcula

### US-041 — A caixa de busca sugere enquanto a pessoa digita

Como visitante, quero ver sugestões enquanto digito, para chegar ao produto ou à categoria sem terminar de escrever.

#### AC-130 — Sugestões de produtos e categorias

- **Dado** os produtos "Vestido Midi" e "Vestido Longo", a categoria "Vestidos" e um vestido em rascunho
- **Quando** o visitante pede sugestões para "vest" (`GET /v1/search/suggestions?q=vest`)
- **Então** vêm até 6 produtos visíveis que começam com o termo, com foto, preço e endereço, e até 3 categorias ativas
- **E** com menos de 2 letras a resposta vem vazia, sem consultar o banco; o rascunho nunca aparece

### US-042 — O visitante vê os resultados numa página de busca

Como visitante, quero uma página com os resultados, os filtros e a ordenação, para comparar com calma.

#### AC-131 — Página de resultados

- **Dado** um termo com resultados
- **Quando** o visitante abre `/busca?q=vestido`
- **Então** vê quantos resultados há e para qual termo, os cartões de produto, os filtros com contagens, a ordenação (relevância por padrão) e "Carregar mais"
- **E** filtros, ordenação e termo ficam no endereço, como na categoria

#### AC-132 — Sem termo, sem resultado e API fora do ar

- **Dado** `/busca` sem termo, um termo sem resultados e a API fora do ar
- **Quando** o visitante abre cada página
- **Então** vê, na ordem: o convite para digitar; o aviso de que nada foi encontrado, com dicas (menos palavras, sem filtros) e links para os departamentos; e o aviso de falha temporária com "tentar de novo"
- **E** nenhuma das três é um erro 404

#### AC-133 — A busca não vai para os buscadores

- **Dado** qualquer página `/busca`
- **Quando** um buscador a lê
- **Então** ela é marcada como `noindex`, com o título "Busca: {termo}"

#### AC-134 — Filtros com contagens na busca e na categoria

- **Dado** a página da busca e a de uma categoria
- **Quando** o visitante marca uma cor, uma loja ou um tamanho
- **Então** as contagens de cada opção aparecem ao lado dela, e uma opção com zero fica desativada (a não ser que esteja marcada)
- **E** cor aparece com a amostra e o nome da paleta, e loja com o nome da loja

### US-043 — A caixa de busca no cabeçalho

Como visitante, quero buscar de qualquer página, pelo cabeçalho, com o teclado ou no celular.

#### AC-135 — Sugestões enquanto digita

- **Dado** a caixa de busca do cabeçalho
- **Quando** o visitante digita 2 letras ou mais e para por 250 ms
- **Então** aparecem as sugestões de produtos e categorias; escolher uma leva à página dela
- **E** uma resposta que chega atrasada, de um termo já trocado, nunca substitui a do termo atual

#### AC-136 — Pelo teclado e pelo leitor de tela

- **Dado** a caixa com sugestões abertas
- **Quando** o visitante usa as setas, Enter e Esc
- **Então** as setas passam pelas sugestões, Enter abre a marcada (ou `/busca?q=` sem nenhuma marcada) e Esc fecha
- **E** a caixa segue o padrão de combobox (papéis e atributos ARIA), e o leitor de tela anuncia quantas sugestões há

#### AC-137 — Sugestão que falha não atrapalha

- **Dado** a API de sugestões fora do ar
- **Quando** o visitante digita e aperta Enter
- **Então** nenhuma sugestão aparece, sem mensagem de erro, e o Enter leva a `/busca?q=` normalmente

#### AC-138 — No celular

- **Dado** uma tela de 360 px
- **Quando** o visitante toca no ícone de busca do cabeçalho
- **Então** a caixa abre ocupando a largura da tela, com o teclado do celular de busca (`type="search"`, `enterkeyhint="search"`)
- **E** fechar a caixa devolve o foco ao ícone

## Fora de escopo

- Busca por voz, por imagem e "você quis dizer" escrito por extenso → depois do portfólio, se valer.
- Cache em memória das buscas (30 s, ARCHITECTURE §8) → só se a medição mostrar necessidade (ASM-043).
- Meilisearch ou outro motor externo → a porta de busca fica pronta para isso, mas o Postgres basta para o catálogo da demonstração (ADR-0007).
- Histórico de buscas da pessoa e buscas populares → Fase 4 (bônus).
- Ordenar por mais vendidos → depois da Fase 2.

## Suposições

<!-- O que estamos ASSUMINDO sem confirmação. Status: aberta | confirmada | invalidada -->

| ID | Suposição | Status | Resolução |
|---|---|---|---|
| ASM-040 | O texto de busca de cada produto (título, categoria, loja e descrição, com os pesos) fica numa coluna mantida pelo banco, com índice GIN. Como categoria e loja estão em outras tabelas, ela é mantida por gatilhos: muda o produto, o nome da categoria ou o da loja, e a coluna se atualiza | confirmada | confirmado pelo dono do produto em 20/12/2026 |
| ASM-041 | A família de cor é calculada pelo banco a partir do `color_hex` (coluna gerada), com uma regra só, por matiz, saturação e luminosidade. O vendedor não escolhe a família; se ela sair estranha para uma cor, ajusta-se a regra | confirmada | confirmado pelo dono do produto em 20/12/2026 |
| ASM-042 | A relevância usa o `ts_rank_cd` do Postgres; a parecença para erros de digitação usa `word_similarity` (trigramas, `pg_trgm`) no título sem acentos, com corte de 0,4. Medido em 20/12/2026: "camsia" → "camisa" dá 0,43 e "vestdo" → "vestido" 0,57, mas "calca" → "camisa" dá 0,33; com 0,3, "calca" traria as camisas | confirmada | confirmado pelo dono do produto em 20/12/2026 |
| ASM-043 | A busca não tem cache próprio: a página é dinâmica, e o catálogo da demonstração (48 produtos) responde rápido sem isso | confirmada | confirmado pelo dono do produto em 20/12/2026 |
| ASM-044 | O filtro de loja passa a aceitar vários slugs (`seller=a,b`). Um slug só continua funcionando como antes, para a página da loja | confirmada | confirmado pelo dono do produto em 20/12/2026 |

## Perguntas em aberto

<!-- O que ainda não sabemos. Status: aberta | respondida -->

| ID | Pergunta | Status | Resposta |
|---|---|---|---|
| Q-018 | O que a caixa de busca sugere enquanto a pessoa digita? | respondida | Produtos e categorias (decidido em 20/12/2026) |
| Q-019 | Os filtros mostram a quantidade de cada opção? | respondida | Sim, na busca e na categoria, considerando os outros filtros (decidido em 20/12/2026) |
| Q-020 | Como o filtro de cor agrupa as cores escritas pelos vendedores? | respondida | Numa paleta base calculada pelo código da cor (decidido em 20/12/2026) |
| Q-021 | O que entra na busca por texto? | respondida | Título, categoria, loja e descrição, com o título pesando mais (decidido em 20/12/2026) |
