# API — Vitrine

Documentação interativa gerada automaticamente em `/docs` (Swagger UI) a partir do OpenAPI. Este arquivo define convenções e o catálogo de endpoints.

## 1. Convenções

| Tema | Convenção |
|---|---|
| Base | `https://api.<dominio>/v1` — versão no path |
| Formato | JSON, `camelCase`; datas ISO 8601 UTC; dinheiro `{ amountCents: number }` em BRL |
| Auth | `Authorization: Bearer <Clerk session JWT>`; rotas públicas marcadas com `@Public()` |
| Paginação | cursor: `?limit=24&cursor=<opaque>` → `{ data, nextCursor }`. Admin pode usar `page`/`pageSize` |
| Filtros | query string; listas separadas por vírgula (`size=P,M`) |
| Erros | `application/problem+json` (RFC 9457): `{ type, title, status, detail, code, errors? }` |
| Idempotência | `Idempotency-Key` obrigatório em `POST /checkout` e endpoints que movimentam dinheiro |
| Concorrência | `ETag`/`If-Match` em edição de produto (evitar sobrescrita) |
| Rate limit | 100 pedidos por minuto por IP em toda a API, somando as rotas (`RATE_LIMIT_PER_MINUTE`); janela deslizante. Toda resposta limitada traz `RateLimit-Limit`, `RateLimit-Remaining` e `RateLimit-Reset` (segundos). Passou: 429 `RATE_LIMITED` com `Retry-After` (segundos até abrir uma vaga) e `retryAfterSeconds`. Ficam de fora `/health/*` e os webhooks do Clerk e do Asaas. Atrás de um proxy (Railway), `TRUST_PROXY_HOPS=1`; com 0 o `X-Forwarded-For` é ignorado. O servidor do site chama a API de um IP só; por isso, com `SITE_API_KEY` configurada (o mesmo valor no site), ele manda `x-site-key` (o segredo) e `x-visitor-ip` (IPv4 ou IPv6 do visitante) e o contador passa a ser do visitante (IPv6 por /64). Segredo ausente, errado ou IP inválido: vale o IP de quem chamou, sem erro; sem `SITE_API_KEY`, os dois cabeçalhos são ignorados. O contador é em memória: serve a instância única da demonstração |

Códigos de erro de domínio (campo `code`): `OUT_OF_STOCK`, `PRICE_CHANGED`, `COUPON_INVALID`, `COUPON_NOT_APPLICABLE`, `SELLER_NOT_ACTIVE` (403, a pessoa tem o papel seller mas a loja está suspensa), `INVALID_STATE_TRANSITION`, `RETURN_WINDOW_EXPIRED`, `IDEMPOTENCY_CONFLICT`, `FORBIDDEN_RESOURCE`, `VALIDATION_FAILED` (400, com `errors: [{ field, message }]`), `SLUG_TAKEN`, `INVALID_CATEGORY_PARENT`, `CATEGORY_NOT_FOUND`, `SELLER_APPLICATION_EXISTS` (409; quando a loja foi rejeitada há menos de 7 dias, traz `canReapplyAt`), `SELLER_APPLICATION_NOT_FOUND`, `SELLER_NOT_FOUND`, `SHIPPING_NOT_CONFIGURED`, `DOCUMENT_TAKEN` (409, uma loja por CPF/CNPJ), `PIX_KEY_NOT_FOUND` e `PIX_KEY_OWNER_MISMATCH` (422), `PIX_KEY_CHECK_UNAVAILABLE` (503, o Asaas não respondeu: tente depois), `PRODUCT_NOT_FOUND`, `PRODUCT_VERSION_CONFLICT` (412, outra escrita gravou antes; traz `currentVersion`), `PRECONDITION_REQUIRED` (428, falta o `If-Match`), `SKU_TAKEN` (409, outra variante ativa da loja usa o SKU; traz `sku`), `SIZE_GRID_MISMATCH` (422, a nova categoria tem outra grade de tamanhos e o produto tem variantes ativas; traz `sizeType`), `VARIANT_NOT_FOUND`, `STOCK_WOULD_BE_NEGATIVE` (422, o ajuste deixaria o estoque abaixo de zero ou do reservado; traz `currentStock`), `INVALID_IMAGE` (422, traz `position` e `reason`), `STORAGE_NOT_CONFIGURED` (503, faltam `SUPABASE_URL` e `SUPABASE_SECRET_KEY`), `STORAGE_UNAVAILABLE` (503, o Storage respondeu com erro; traz `providerStatus`), `PRODUCT_NOT_PUBLISHABLE` (422, falta algo para o produto estar à venda; traz `missing`: `images`, `stock` ou `variants`), `RATE_LIMITED` (429, pedidos demais do mesmo IP; traz `retryAfterSeconds`), `ADDRESS_NOT_FOUND` (404) e `ADDRESS_LIMIT` (422, já são 10 endereços; traz `limit`).

Rotas `/admin/*` respondem 404 (e não 403) para quem não é admin, e toda escrita bem-sucedida grava `audit_logs`.

## 2. Endpoints

Legenda de acesso: 🌐 público · 👤 autenticado · 🏪 vendedor · 🛡️ admin · 🔏 assinatura de webhook

### Catálogo e lojas
| Método | Rota | Acesso | Descrição |
|---|---|---|---|
| GET | `/categories` | 🌐 | Árvore de categorias |
| GET | `/products` | 🌐 | Produtos à venda: ativos, de loja aprovada e com alguma variante disponível. `q` (até 100 caracteres, sem caracteres de controle) busca no título, na categoria, na loja e na descrição, tolerando acentos, plurais e erros de digitação. Filtros `category` (slug, inclui as subcategorias; inexistente ou arquivada: 404 `CATEGORY_NOT_FOUND`), `seller` (slugs das lojas, separados por vírgula; loja desconhecida ou não aprovada: 400), `color` (famílias da paleta base: preto, branco, cinza, bege, marrom, vermelho, rosa, laranja, amarelo, verde, azul e roxo), `size=P,M` (qualquer um), `priceMin` e `priceMax` (centavos), `condition`, `promo` e `includeSoldOut` (esgotados marcados com `soldOut`, no fim). Tamanho, cor, preço e promoção valem para a mesma variante. `facets=true` (só sem cursor) acrescenta `facets`: para tamanho, cor (com a amostra `hex`), loja e condição, cada opção com quantos produtos a lista teria ao marcá-la, considerando os outros filtros; as marcadas vêm mesmo com zero. `sort`: `relevance` (padrão com `q`; sem `q`, 400), `newest` (padrão sem `q`), `price_asc` ou `price_desc`. `limit` até 24. Responde `{ data, nextCursor, facets }`; o cursor vale só para a mesma ordenação (e, na relevância, para o mesmo `q`). Filtro inválido: 400. |
| GET | `/products` | 🌐 | Produtos à venda: ativos, de loja aprovada e com alguma variante disponível. `q` (até 100 caracteres, sem caracteres de controle) busca no título, na categoria, na loja e na descrição, tolerando acentos, plurais e erros de digitação. Filtros `category` (slug, inclui as subcategorias; inexistente ou arquivada: 404 `CATEGORY_NOT_FOUND`), `seller` (slug da loja), `size=P,M` (qualquer um), `priceMin` e `priceMax` (centavos), `condition`, `promo` e `includeSoldOut` (esgotados marcados com `soldOut`, no fim). Tamanho, preço e promoção valem para a mesma variante. `sort`: `relevance` (padrão com `q`; sem `q`, 400), `newest` (padrão sem `q`), `price_asc` ou `price_desc`. `limit` até 24. Responde `{ data, nextCursor }`; o cursor vale só para a mesma ordenação (e, na relevância, para o mesmo `q`). Filtro inválido: 400. Feature `busca`, a seguir: `color`, `seller` com vários slugs e `facets` |
| GET | `/search/suggestions` | 🌐 | Sugestões da caixa de busca: `?q=` com até 100 caracteres (caractere de controle ou mais que isso: 400). Responde `{ products, categories }`: até 6 produtos à venda (ativos, de loja aprovada e com variante disponível) cujo título, categoria ou loja tem uma palavra começando pelo termo, os mais relevantes primeiro, cada um com `id`, `slug`, `title`, `store`, `coverUrl`, `priceCents`, `compareAtCents` e `href` (`/loja/{loja}/{produto}`); e até 3 categorias ativas, com `name`, `slug` e `href` (`/c/{slug}`). Com menos de 2 letras, as duas listas vêm vazias, sem consultar o banco. `Cache-Control: no-store` |
| GET | `/products/{id}/availability` | 🌐 | Disponibilidade de agora por variante (`available`, `lowStock` 1 ou 2), sem a quantidade exata; `Cache-Control: no-store`. Produto que não está à venda: 404 `PRODUCT_NOT_FOUND` |
| GET | `/products/{id}/reviews` | 🌐 | Avaliações paginadas + distribuição |
| GET | `/stores` | 🌐 | Lojas aprovadas com algum produto à venda, por nome, com a quantidade |
| GET | `/stores/{loja}` | 🌐 | Perfil público: nome, bio, Instagram e data de entrada. Loja não aprovada: 404 `SELLER_NOT_FOUND`. Os produtos dela vêm de `/products?seller={loja}` |
| GET | `/stores/{loja}/products/{produto}` | 🌐 | Página do produto: fotos na ordem, variantes ativas na ordem dos tamanhos com a disponibilidade, loja e caminho da categoria com o guia de medidas. O slug do produto só é único na loja. Fora de venda: 404 `PRODUCT_NOT_FOUND`; esgotado: 200 com `soldOut` |

### Carrinho e frete
| Método | Rota | Acesso | Descrição |
|---|---|---|---|
| GET | `/cart` | 🌐/👤 | O carrinho conferido, agrupado por loja (`groups`), com preço, estoque e situação de agora: `priceChanged` (uma vez), `available` (falso fica fora dos totais) e `adjusted` (quantidade reduzida ao disponível). Totais: `subtotalCents`, `shippingCents`, `discountCents` (0) e `totalCents`. Sem carrinho, ou com token desconhecido: o carrinho vazio. `?zipCode=` (8 dígitos, com ou sem traço; inválido ou fora de qualquer faixa: 400): frete de cada loja com algo disponível, pela região do CEP (faixas dos Correios no código) e pela tabela da loja: `{ status: 'ok', priceCents, free, handlingDays }`, grátis a partir do limite dela; sem tabela, `{ status: 'unavailable' }`, fora do total |
| POST | `/cart/items` | 🌐/👤 | `{ variantId, quantity }`: soma a mesma variante. Com login, o carrinho da conta; sem, o do cabeçalho `X-Cart-Token` (sem carrinho, cria e devolve `cartToken` uma única vez). De 1 a 10 por item (400), no máximo o disponível (422 `OUT_OF_STOCK`, com `available`), até 50 itens (422 `CART_FULL`). Fora de venda: 422 `VARIANT_UNAVAILABLE`; da própria loja: 422 `OWN_PRODUCT` (RN-16). Responde `{ item, itemCount, cartToken? }` |
| PATCH | `/cart/items/{id}` | 🌐/👤 | `{ quantity }`, com as mesmas regras. Item de outro carrinho: 404 `CART_ITEM_NOT_FOUND` |
| DELETE | `/cart/items/{id}` | 🌐/👤 | Tira o item (204). Item de outro carrinho: 404 `CART_ITEM_NOT_FOUND` |
| POST | `/cart/merge` | 👤 | Junta o carrinho do visitante (`X-Cart-Token`) ao da conta: soma por variante, limitado ao disponível e a 10, sem o que é da loja de quem pede (RN-16), e apaga o do visitante. Sem carrinho na conta, o do visitante passa a ser dela. Token ausente, desconhecido ou já usado: nada muda. Responde o carrinho da conta |
| POST | `/cart/coupons` | 👤 | Aplica cupom `{ code }` |
| DELETE | `/cart/coupons/{code}` | 👤 | Remove cupom |
| POST | `/shipping/quote` | 🌐/👤 | `{ zipCode }` → frete por loja |

### Checkout
| Método | Rota | Acesso | Descrição |
|---|---|---|---|
| POST | `/checkout` | 👤 | `{ addressId }` → 201 `{ orderId, number, checkoutUrl, expiresAt }`: confere o carrinho da conta, reserva o estoque por 15 minutos e cria o pedido `PENDING_PAYMENT` (`number` é o `VT-000123`, um sub-pedido por loja, preço, frete, comissão e endereço congelados) e o Checkout hospedado do Asaas (Pix e cartão), para onde levar a pessoa (`checkoutUrl`). O carrinho não é esvaziado (só quando o pagamento é confirmado). Recusas, sem criar pedido nem reservar nada: 422 `CART_EMPTY`; 422 `OWN_PRODUCT` (item da própria loja, RN-16); 404 `ADDRESS_NOT_FOUND` (endereço de outra pessoa ou inexistente); 409 `PRICE_CHANGED` (`items`: `variantId`, `title`, `fromCents` que o carrinho mostrou e `toCents` de agora; o carrinho não é alterado e a próxima leitura dele traz o aviso); 409 `OUT_OF_STOCK` (`items`: `requested` e `available`; também quando duas compras disputam a última unidade: uma recebe 201 e a outra 409); 409 `ITEM_UNAVAILABLE` (`items`: produto fora de venda, loja suspensa ou variante fora da grade); 422 `SHIPPING_UNAVAILABLE` (`stores`: as lojas sem frete para o CEP do endereço). A conferência segue esta ordem: vazio, própria loja, preço, estoque, fora de venda, endereço, frete. **`Idempotency-Key` é obrigatório** (1 a 255 caracteres visíveis, sem espaço; sem ele ou fora do formato, 400 com `errors[].field` = `Idempotency-Key`) e vale por 24 horas, **por pessoa**: a mesma chave de outra pessoa não se mistura. Mesma chave e mesmo corpo: a mesma resposta (201), sem outro pedido, outra reserva nem outra chamada ao Asaas, mesmo que o carrinho ou o preço tenham mudado depois; mesma chave e outro corpo (`addressId` diferente): 422 `IDEMPOTENCY_CONFLICT`. **Asaas fora do ar (AC-164):** se o Asaas não criar o Checkout, a resposta é 502 `PAYMENT_PROVIDER_UNAVAILABLE`, o pedido fica `PAYMENT_FAILED`, as reservas são soltas na mesma requisição (uma transação) e o carrinho continua como estava; a chave de idempotência fica livre e uma nova tentativa (com a mesma chave ou outra) cria outro pedido. Duas requisições iguais ao mesmo tempo: a segunda espera a primeira e recebe a mesma resposta (409 `REQUEST_IN_PROGRESS` se a primeira passar de 15 s; uma chave em andamento há mais de 2 minutos é tida como abandonada e retomada). Só o 201 fica guardado (ASM-053): depois de uma recusa (409, 422) ou de uma falha, a mesma chave pode tentar de novo. **Pedido pendente igual (AC-163):** com outra chave, mas o mesmo carrinho (variantes, quantidades e preços) e o mesmo endereço (campo a campo, não o id), e um pedido ainda `PENDING_PAYMENT` com mais de 2 minutos de reserva pela frente e já com a página de pagamento, a resposta é a desse pedido e dessa página (também 201), sem reservar de novo e sem chamar o Asaas; mudou um item, uma quantidade, um preço ou o endereço, nasce outro pedido, e o pedido pendente anterior da mesma pessoa expira na mesma hora (a reserva dele é solta e o Checkout dele é cancelado no Asaas). **Expiração (AC-167):** um job a cada minuto expira os pedidos `PENDING_PAYMENT` ou `PAYMENT_FAILED` cuja reserva venceu, solta o estoque e manda cancelar o Checkout em outro job, com novas tentativas (a falha do Asaas não segura a expiração); um pedido pago antes não é tocado (AC-168) |
| GET | `/checkout/{orderId}/status` | 👤 | A situação do pedido, para a página de confirmação perguntar a cada 2 s (sem cache): `{ orderId, number, status, expiresAt, checkoutUrl, paidAt, totalCents, stores }`. Depois de pago, `stores` traz o que veio de cada loja (itens como foram comprados, subtotal, frete e o prazo de envio `shipDeadlineAt`); antes, nulo (feature `confirmacao`, AC-182). `status` é `PENDING_PAYMENT`, `PAID`, `PAYMENT_FAILED` ou `EXPIRED` (e `COMPLETED`/`CANCELED`, depois de pago); `expiresAt` é o vencimento da reserva; `checkoutUrl` é a página de pagamento só enquanto ela vale (aguardando o pagamento, ou com a tentativa falha, e dentro da reserva), senão `null`. Pedido de outra pessoa, ou que não existe: 404 `ORDER_NOT_FOUND` |

### Minha conta
| Método | Rota | Acesso | Descrição |
|---|---|---|---|
| GET / PATCH | `/me` | 👤 | Perfil |
| GET / POST | `/me/addresses` | 👤 | Meus endereços de entrega. A lista traz o principal na frente e depois do mais novo para o mais antigo. Cada um é `{ id, label, recipientName, zipCode, street, number, complement, district, city, state, isDefault, createdAt }`: `zipCode` com os 8 dígitos e sem traço (o traço é aceito na entrada), `state` a UF em maiúsculas, `complement` pode ser nulo (vazio ou nulo apaga). O primeiro nasce principal; marcar `isDefault` desmarca o outro, na mesma transação. No máximo 10 por pessoa: 422 `ADDRESS_LIMIT`. Campo inválido (CEP fora de 8 dígitos, UF inexistente, número vazio, caractere de controle): 400 com `errors[].field` igual ao nome do campo |
| GET / PATCH / DELETE | `/me/addresses/{id}` | 👤 | Um endereço meu. De outra pessoa, ou que não existe: 404 `ADDRESS_NOT_FOUND`. `PATCH` só muda o que veio (corpo vazio: 400); `isDefault: true` troca o principal, e `false` no principal não muda nada. `DELETE` (204) do principal promove o mais recente dos que sobraram |
| GET | `/me/orders` | 👤 | Meus pedidos |
| GET | `/me/orders/{id}` | 👤 | Detalhe com sub-pedidos e rastreios |
| POST | `/me/seller-orders/{id}/confirm-delivery` | 👤 | Confirma recebimento |
| POST | `/me/seller-orders/{id}/cancel` | 👤 | Cancela se prazo de despacho estourou (RN-8) |
| POST | `/me/seller-orders/{id}/returns` | 👤 | Solicita devolução |
| POST | `/me/returns/{id}/shipped` | 👤 | Informa rastreio do envio de volta |
| POST | `/me/returns/{id}/escalate` | 👤 | Escala devolução rejeitada ao admin |
| GET / POST / DELETE | `/me/wishlist[/{productId}]` | 👤 | Wishlist |
| POST | `/order-items/{id}/review` | 👤 | Avalia item entregue |
| POST | `/me/data-export` | 👤 | Gera exportação LGPD (enviada por e-mail) |
| DELETE | `/me` | 👤 | Exclui conta (anonimiza dados com histórico financeiro) |

### Vendedor
| Método | Rota | Acesso | Descrição |
|---|---|---|---|
| GET / POST | `/seller/application` | 👤 | Candidatura e situação da própria loja (qualquer pessoa logada). O POST confere o titular da chave Pix no Asaas antes de gravar |
| GET / PATCH | `/seller/me` | 🏪 | Dados da loja |
| GET / PUT | `/seller/pix-key` | 🏪 | Chave Pix de recebimento; o PUT confere o titular no Asaas com os mesmos erros da candidatura (`PIX_KEY_NOT_FOUND`, `PIX_KEY_OWNER_MISMATCH`, `PIX_KEY_CHECK_UNAVAILABLE`); se falhar, a chave antiga continua. Auditado (`seller.pix_key_change`) |
| GET / PUT | `/seller/shipping` | 🏪 | Frete da loja: `originZip` (8 dígitos), `rates { N, NE, CO, SE, S }` em centavos, `freeShippingThresholdCents` (opcional, > 0), `handlingDays` (1 a 5). O PUT substitui tudo; o GET sem configuração responde 404 `SHIPPING_NOT_CONFIGURED` |
| GET / POST | `/seller/products` | 🏪 | Listar (`?status=`, do mais recente para o mais antigo, com capa, menor preço e estoque total) e criar o rascunho (slug do título, único na loja: `-2`, `-3`...). Categoria precisa ser ativa e sem subcategorias |
| GET / PATCH / DELETE | `/seller/products/{id}` | 🏪 | Detalhe, editar as informações e arquivar (não apaga, RN-17; arquivado é final). O GET e as escritas respondem `ETag: "<versão>"`; PATCH e DELETE exigem `If-Match` (desatualizado: 412 `PRODUCT_VERSION_CONFLICT` com `currentVersion`; ausente: 428 `PRECONDITION_REQUIRED`). Produto de outra loja: 404 `PRODUCT_NOT_FOUND` |
| POST | `/seller/products/{id}/publish` | 🏪 | Publicar, com `If-Match`: rascunho → ativo, com `publishedAt`. Exige pelo menos uma foto e uma variante ativa com estoque; senão 422 `PRODUCT_NOT_PUBLISHABLE` com `missing` (`images`, `stock`). Fora do rascunho: 422 `INVALID_STATE_TRANSITION`. O produto publicado (ativo ou suspenso) não fica sem foto nem sem grade: a troca que esvazia uma delas dá 422 `PRODUCT_NOT_PUBLISHABLE` (`images`, `variants`); estoque zero pode |
| GET / PUT | `/seller/products/{id}/variants` | 🏪 | Grade de variantes ativas, na ordem dos tamanhos, com o `ETag` do produto. O PUT manda a grade inteira (`{ variants: [...] }`, até 100) e exige `If-Match`. A chave é tamanho + cor (sem diferenciar maiúsculas na cor): quem continua mantém o id, quem sai é arquivada e quem volta é reativada. O PUT recalcula o menor preço. Tamanhos da grade do tipo da categoria (roupas PP a XGG, calçados 33 a 46, único U). SKU opcional, gerado como `SLUG-TAMANHO-COR`; repetido na loja dá 409 `SKU_TAKEN`. As fotos de uma cor que saiu passam a valer para todas |
| PATCH | `/seller/variants/{id}/stock` | 🏪 | Ajuste de estoque `{ delta }` ou `{ absolute }`, sem `If-Match` e sem mudar a versão do produto. Atômico no banco: ajustes simultâneos não se perdem. Abaixo de zero (ou do reservado): 422 `STOCK_WOULD_BE_NEGATIVE`. Responde `{ id, stock }` |
| GET / PUT | `/seller/products/{id}/images` | 🏪 | Fotos do produto, na ordem (a primeira é a capa), com a URL pública e o `ETag` do produto. O PUT manda a lista inteira (`{ images: [{ path, alt?, color? }] }`, de 0 a 8, sem repetir) e exige `If-Match`. Cada arquivo precisa ser da pasta da loja, ter sido pedido em `/seller/uploads` e estar no Storage com tipo e tamanho reais válidos; a cor, se vier, é de uma variante ativa. Problema num arquivo: 422 `INVALID_IMAGE` com `position` e `reason` (`outside-folder`, `not-uploaded`, `missing`, `type`, `size`, `color`). As que saíram vão para a limpeza |
| POST | `/seller/uploads` | 🏪 | URL assinada para o navegador enviar uma foto direto ao Storage (`PUT` com `Content-Type`). Entrada `{ contentType, sizeBytes }`: JPEG, PNG ou WebP de até 5 MB (senão 400, sem chamar o Storage). Responde 201 `{ path, uploadUrl, expiresAt }`: o arquivo vai para `sellers/{sellerId}/` com nome aleatório, e a URL vale o que o Storage define (2 h no Supabase). Sem o Supabase configurado: 503 `STORAGE_NOT_CONFIGURED` |
| GET | `/seller/orders` | 🏪 | Sub-pedidos (filtro por status) |
| GET | `/seller/orders/{id}` | 🏪 | Detalhe |
| POST | `/seller/orders/{id}/ship` | 🏪 | `{ carrier, trackingCode }` |
| POST | `/seller/orders/{id}/cancel` | 🏪 | Cancela antes do despacho |
| GET | `/seller/returns` | 🏪 | Devoluções |
| POST | `/seller/returns/{id}/approve` · `/reject` · `/received` | 🏪 | Fluxo de devolução |
| GET / POST / PATCH | `/seller/coupons[/{id}]` | 🏪 | Cupons da loja |
| GET | `/seller/finance/summary` | 🏪 | A liberar, liberado, estornado |
| GET | `/seller/finance/ledger` | 🏪 | Extrato |
| GET | `/seller/metrics` | 🏪 | Métricas do dashboard `?from&to` |

### Admin
| Método | Rota | Acesso | Descrição |
|---|---|---|---|
| GET | `/admin/sellers?status=` | 🛡️ | Lojas de uma situação (`status` obrigatório), da candidatura mais antiga para a mais nova, com o CPF/CNPJ completo, a conta dona e o titular da chave Pix |
| POST | `/admin/sellers/{id}/approve` · `/reject` · `/suspend` · `/reinstate` | 🛡️ | `PENDING → APPROVED \| REJECTED`, `APPROVED → SUSPENDED`, `SUSPENDED → APPROVED`; o resto é `INVALID_STATE_TRANSITION` (422). `reject` e `suspend` exigem `{ reason }`. Aprovar dá o papel `seller` na hora |
| PATCH | `/admin/sellers/{id}/commission` | 🛡️ | `{ commissionBps }` de 0 a 10000 (800 = 8%), ou `null` para a padrão; a resposta traz `effectiveCommissionBps` |
| GET / POST / PATCH / DELETE | `/admin/categories[/{id}]` | 🛡️ | Árvore com as arquivadas; DELETE arquiva em cascata (204) |
| POST | `/admin/categories/{id}/restore` | 🛡️ | Restaura só a categoria (exige a pai ativa) |
| POST | `/admin/products/{id}/suspend` · `/reinstate` | 🛡️ | Moderação: `ACTIVE → SUSPENDED` (exige `{ reason }`, mostrado ao vendedor) e `SUSPENDED → ACTIVE` (mantém o `publishedAt`); o resto é `INVALID_STATE_TRANSITION` (422). Sem `If-Match`, mas a versão do produto sobe. Auditado (`product.suspend`, `product.reinstate`), com o antes e o depois. Responde o produto com o `sellerId` |
| POST | `/admin/reviews/{id}/hide` · `/restore` | 🛡️ | |
| GET | `/admin/orders[/{id}]` | 🛡️ | Todos os pedidos |
| POST | `/admin/seller-orders/{id}/refund` | 🛡️ | Reembolso manual `{ amountCents, reason }` |
| GET | `/admin/returns?status=ESCALATED` | 🛡️ | Devoluções escaladas |
| POST | `/admin/returns/{id}/resolve` | 🛡️ | Decide a favor de comprador/vendedor |
| GET | `/admin/chargebacks` | 🛡️ | Chargebacks (contestações de cartão) |
| GET / POST / PATCH | `/admin/coupons[/{id}]` | 🛡️ | Cupons de plataforma |
| GET / PATCH | `/admin/settings` | 🛡️ | Comissão padrão, prazos |
| GET | `/admin/metrics` | 🛡️ | GMV, receita, pedidos, lojas |
| GET | `/admin/audit-logs` | 🛡️ | Auditoria |

### Webhooks e operação
| Método | Rota | Acesso | Descrição |
|---|---|---|---|
| POST | `/webhooks/asaas` | 🔏 | Eventos do Asaas (pagamentos, checkout, transferências, chargebacks). Token no cabeçalho `asaas-access-token`, comparado em tempo constante: sem ele, ou sem `ASAAS_WEBHOOK_TOKEN` configurado, responde 401. Cada evento é processado uma vez pelo `id` (o reenvio responde 200 sem reprocessar), e o estado do objeto é buscado na API do Asaas, não lido do aviso. **Pagamento que não paga o pedido (AC-175):** se o pedido já expirou (ou não tem reserva ativa), ou o valor pago difere do total, o pedido não muda e o pagamento é estornado por inteiro, por um job (`checkout.refund-late-payment`, com novas tentativas: o Asaas recusa o estorno logo depois do recebimento); o `payments` fica `REFUNDED` com o valor, a data e o motivo (`LATE_PAYMENT` ou `AMOUNT_MISMATCH`) e o fato `LatePaymentRefunded` sai pela outbox, uma vez só. Esgotadas as tentativas, o alerta vai para o log |
| POST | `/webhooks/clerk` | 🔏 | Sincronização de usuários (Svix) |
| GET | `/health/live` · `/health/ready` | 🌐 | Health checks |
