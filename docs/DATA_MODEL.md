# Modelo de dados — Vitrine

Postgres (Supabase), schema gerenciado por Prisma. Convenções:
- PK `id` UUID v7 (ordenável no tempo).
- `created_at`, `updated_at` em todas as tabelas (UTC).
- Dinheiro em `*_cents INTEGER` (BRL). Nunca float.
- Exclusão lógica (`archived_at`/`deleted_at`) onde há histórico financeiro.

## 1. Diagrama entidade-relacionamento

```mermaid
erDiagram
  users ||--o{ addresses : has
  users ||--o| sellers : "may own"
  users ||--o{ orders : places
  users ||--o| carts : has
  users ||--o{ wishlist_items : saves
  users ||--o{ reviews : writes

  sellers ||--o{ products : sells
  sellers ||--o{ seller_orders : fulfills
  sellers ||--o| shipping_settings : configures
  sellers ||--o{ coupons : "issues (seller coupon)"
  sellers ||--o{ transfers : receives

  categories ||--o{ categories : parent
  categories ||--o{ products : classifies

  products ||--o{ product_variants : has
  products ||--o{ product_images : has
  products ||--o{ reviews : receives

  product_variants ||--o{ cart_items : in
  product_variants ||--o{ order_items : "snapshotted in"
  product_variants ||--o{ stock_reservations : reserves

  carts ||--o{ cart_items : contains

  orders ||--|{ seller_orders : "split into"
  orders ||--o| payments : "paid by"
  orders ||--o{ coupon_redemptions : uses
  orders ||--o{ stock_reservations : holds

  seller_orders ||--|{ order_items : contains
  seller_orders ||--o| transfers : "paid out by"
  seller_orders ||--o{ return_requests : may
  seller_orders ||--o{ ledger_entries : records

  payments ||--o{ refunds : has
  payments ||--o{ chargebacks : has
  return_requests ||--o| refunds : triggers
```

## 2. Tabelas

### Identidade
**users** — `id`, `clerk_id` (único), `email` (único), `name`, `phone`, `roles text[]` (`customer`,`seller`,`admin`), `deleted_at`.

**addresses** — `id`, `user_id`, `label`, `recipient_name`, `zip_code` (8 dígitos, sem traço), `street`, `number` (texto: aceita "S/N"), `complement` (nulo), `district`, `city`, `state` (UF, 2 letras maiúsculas), `is_default`, `created_at`, `updated_at`. Até 10 por pessoa (regra da aplicação, com a pessoa travada na escrita). No máximo um principal por pessoa: índice único parcial `WHERE is_default`. CEP e UF também são `CHECK` no banco. A lista sai com o principal na frente e depois por `created_at` decrescente (índice `user_id, created_at DESC`).

### Vendedores
**sellers** — `id`, `user_id` (único), `store_name`, `slug` (único), `bio`, `instagram`, `main_category_id` (categoria ativa), `logo_url`, `banner_url` (feature `vitrine`), `document_encrypted` (CPF/CNPJ cifrado com AES-256-GCM; chave em `SELLER_DOCUMENT_KEY`), `document_hash` (HMAC-SHA256 dos dígitos, **único**: uma loja por documento), `status` (`PENDING`,`APPROVED`,`REJECTED`,`SUSPENDED`), `pix_key_type` (`CPF`,`CNPJ`,`EMAIL`,`PHONE`,`EVP`), `pix_key` (destino dos repasses, ADR-0012), `pix_key_owner_name`, `pix_key_owner_document` (mascarado, como o Asaas devolve), `pix_key_verified_at` (a chave só é gravada depois de conferida), `commission_bps` (nulo = padrão; 1200 = 12%), `rating_avg`, `rating_count` (feature `vitrine`), `applied_at`, `approved_at`, `rejected_at`, `rejection_reason`, `suspended_at`, `suspension_reason`.

**shipping_settings** — `seller_id` (PK), `origin_zip`, `rates jsonb` (por região: `{ "SE": 1990, "S": 2490, ... }`), `free_shipping_threshold_cents` (nulo = sem frete grátis), `handling_days` (1 a 5). Os limites também são `CHECK` no banco; a loja substitui a configuração inteira a cada `PUT`.

### Catálogo
**categories** — `id`, `parent_id`, `name`, `slug` (único na árvore inteira, inclusive entre arquivadas), `position`, `size_type` (`CLOTHING`, `SHOES`, `ONE_SIZE`: define a grade de tamanhos das variantes), `size_chart jsonb` (`{ columns, rows }`), `archived_at` (arquivada junto com as descendentes; nunca apagada).

**products** — `id`, `seller_id`, `category_id` (categoria sem subcategorias ativas), `title`, `slug` (único por loja; não muda com o título), `description` (texto puro, até 5.000), `condition` (`NEW`,`USED`), `status` (`DRAFT`,`ACTIVE`,`ARCHIVED`,`SUSPENDED`), `version` (sobe a cada escrita; é o `ETag`, e o `If-Match` evita sobrescrever), `min_price_cents` (denormalizado p/ ordenação), `published_at`, `suspended_at`, `suspension_reason`, `archived_at`. `search_vector tsvector` (feature `busca`): título (A), categoria e loja (B) e descrição (C), mantido por gatilhos no banco (ADR-0007). Feature `vitrine`: `sold_count`, `rating_avg`, `rating_count`.

**product_variants** — `id`, `product_id`, `seller_id` (cópia do produto, para o SKU único por loja), `sku`, `size`, `color`, `color_hex`, `color_family` (gerada pelo banco a partir do `color_hex`: a família da paleta base do filtro, feature `busca`), `price_cents`, `compare_at_cents`, `stock`, `reserved`, `weight_grams`, `archived_at` (sair da grade arquiva; voltar reativa a mesma linha).
Restrição: `CHECK (stock >= 0 AND reserved >= 0 AND reserved <= stock)`, preço > 0, preço "de" > preço, peso de 1 a 30.000 g, `color_hex` `#RRGGBB`; `UNIQUE(product_id, size, color)`; SKU único entre as variantes ativas da loja (índice único parcial `(seller_id, sku) WHERE archived_at IS NULL`).

**product_images** — `id`, `product_id`, `path` (arquivo no Storage; chave estrangeira para `uploads`), `alt`, `position` (0 a 7, única por produto; 0 = capa), `color` (nulo = todas as cores). A URL pública sai do `path`.

**uploads** — `path` (PK, `sellers/{sellerId}/...`), `seller_id`, `content_type`, `size_bytes`, `created_at`, `detached_at` (quando saiu de um produto). Nunca usado há mais de 24 h, ou desligado há mais de 24 h: a limpeza apaga do Storage e daqui.

### Carrinho
**carts** — `id`, `user_id` (único; nulo no carrinho de visitante), `token_hash` (único; SHA-256 do token do visitante, que nunca é guardado; nulo no da conta), `last_used_at` (a limpeza apaga o de visitante sem uso há 30 dias), `created_at`. `CHECK`: é da conta ou do visitante, nunca os dois. **cart_items** — `id`, `cart_id`, `variant_id` (único no carrinho), `quantity` (1 a 10, `CHECK`), `price_seen_cents` (o preço que o comprador viu por último, para avisar quando muda), `added_at`.
**cart_items** — `id`, `cart_id`, `variant_id`, `quantity`; `UNIQUE(cart_id, variant_id)`.
**cart_coupons** — `cart_id`, `coupon_id`.

### Pedidos
**orders** — `id`, `number` (sequencial legível, ex. `VT-000123`), `user_id`, `status`, `shipping_address jsonb` (snapshot), `items_total_cents`, `shipping_total_cents`, `discount_total_cents`, `grand_total_cents`, `reservation_expires_at`, `fingerprint` (SHA-256 dos itens com quantidade e preço e do endereço: o pedido pendente da mesma pessoa com a mesma impressão é reaproveitado, AC-163; nula nos pedidos anteriores à T-045; índice por `user_id`, `fingerprint`), `paid_at`, `canceled_at`. O `number` vem da sequência `order_number_seq` (`VT-` e seis dígitos; uma transação desfeita pode pular um número, ASM-051) e é gravado na mesma transação da reserva, depois dela. A chave de idempotência **não** fica aqui: é por pessoa e vive em `idempotency_keys`. `CHECK`: valores não negativos, `grand_total = items + shipping - discount` e maior que zero.

**seller_orders** — `id`, `order_id`, `seller_id`, `status`, `items_subtotal_cents`, `shipping_cents`, `seller_discount_cents`, `platform_discount_cents`, `commission_bps`, `commission_cents`, `payout_amount_cents`, `tracking_code`, `carrier`, `shipped_at`, `delivered_at`, `ship_deadline_at`, `payout_eligible_at`. Único por (`order_id`, `seller_id`). A comissão (`commission_bps` da loja na hora, `commission_cents` sobre o subtotal dos itens) e o repasse (`payout_amount_cents` = subtotal − desconto da loja − comissão + frete) ficam congelados; o frete não paga comissão (ASM-052). `CHECK` fecha as contas e limita `commission_bps` a 0–10000.

**order_items** — `id`, `seller_order_id`, `variant_id`, `product_title`, `variant_label`, `image_url`, `unit_price_cents`, `quantity`, `total_cents`, `refunded_quantity`. `image_url` é a URL pública da capa na hora da compra. Único por (`seller_order_id`, `variant_id`); `CHECK`: `total_cents = unit_price_cents × quantity`.

**stock_reservations** — `id`, `order_id`, `variant_id`, `quantity`, `status` (`ACTIVE`,`COMMITTED`,`RELEASED`), `expires_at`. Uma por (`order_id`, `variant_id`). O `reserved` da variante sobe por `UPDATE ... WHERE stock - reserved >= q`, na mesma transação.

### Pagamentos e financeiro
**payments** — `id`, `order_id` (único), `asaas_checkout_id` (único), `asaas_payment_id` (único, preenchido quando o comprador paga), `checkout_url` (a página de pagamento do Asaas, devolvida de novo se o pedido for repetido), `status` (`PENDING`,`CONFIRMED`,`RECEIVED`,`REFUNDED`,`EXPIRED`,`CANCELED`), `billing_type` (`PIX`,`CREDIT_CARD`; nulo até a pessoa pagar, porque o Checkout aceita os dois), `amount_cents`, `net_amount_cents` (após a taxa do Asaas), `amount_refunded_cents`, `refunded_at` e `refund_reason` (`LATE_PAYMENT`, `AMOUNT_MISMATCH`: gravados uma vez, junto do valor, quando o pagamento é estornado sem pagar o pedido; o e-mail do Pix devolvido lê daqui, e o `CHECK` exige data e motivo quando há valor estornado; o valor pode passar do total do pedido no `AMOUNT_MISMATCH`), `confirmed_at`, `received_at` (dinheiro disponível: Pix na hora, cartão em D+32), `estimated_credit_date`.

**transfers** — `id`, `seller_order_id` (único), `seller_id`, `asaas_transfer_id` (único), `external_reference` (único, `payout:<seller_order_id>`; idempotência no Asaas), `pix_key` (chave usada no envio), `amount_cents`, `debt_offset_cents` (dívida da loja abatida neste repasse), `status` (`PENDING`,`PAID`,`FAILED`), `failure_reason`.

**refunds** — `id`, `payment_id`, `seller_order_id`, `return_request_id`, `asaas_refund_reference`, `amount_cents`, `seller_share_cents` (parte que sai do repasse da loja ou vira dívida), `reason`, `status`.

**chargebacks** — `id`, `payment_id`, `asaas_chargeback_reference`, `amount_cents`, `reason`, `status` (`REQUESTED`,`IN_DISPUTE`,`WON`,`LOST`), `evidence_due_by`.

**ledger_entries** — livro-razão append-only por sub-pedido: `id`, `seller_order_id`, `type` (`SALE`,`COMMISSION`,`SELLER_DISCOUNT`,`REFUND`,`TRANSFER`,`DEBT_OFFSET`,`CHARGEBACK`), `amount_cents` (com sinal), `reference_id`. Saldo do vendedor = soma das entradas; sub-pedido com saldo negativo depois do repasse é dívida da loja, abatida nos próximos repasses (`DEBT_OFFSET`). Permite auditoria e reconciliação com o Asaas.

### Promoções e engajamento
**coupons** — `id`, `code` (único, case-insensitive), `seller_id` (nulo = plataforma), `type` (`PERCENT`,`FIXED`), `value` (bps ou centavos), `min_subtotal_cents`, `max_discount_cents`, `starts_at`, `ends_at`, `usage_limit`, `per_user_limit`, `used_count`, `active`.
**coupon_redemptions** — `coupon_id`, `order_id`, `user_id`, `discount_cents`.
**reviews** — `id`, `product_id`, `order_item_id` (único), `user_id`, `rating` (1–5), `title`, `body`, `photos text[]`, `status` (`PUBLISHED`,`HIDDEN`).
**wishlist_items** — `user_id`, `product_id` (PK composta).
**return_requests** — `id`, `seller_order_id`, `items jsonb` (`[{orderItemId, quantity}]`), `reason`, `description`, `photos`, `status`, `return_tracking_code`, `resolved_at`.

### Infraestrutura
**outbox_events** — `id`, `aggregate_type`, `aggregate_id`, `type`, `payload jsonb`, `created_at`, `published_at`, `attempts`.
**asaas_events** — `id` (= `id` do evento do Asaas), `type`, `received_at`, `processed_at`.
**idempotency_keys** — `user_id` + `key` (chave primária: a chave é de cada pessoa), `request_hash`, `claim_id` (o dono atual da chave: a retomada de uma chave abandonada troca o dono, e só ele guarda a resposta ou a solta), `response jsonb`, `status_code`, `expires_at`, `created_at`.
**audit_logs** — `id`, `actor_user_id`, `action`, `entity_type`, `entity_id`, `before jsonb`, `after jsonb`, `ip`, `created_at`.
**platform_settings** — `key`, `value jsonb` (comissão padrão, prazos).

## 3. Máquinas de estado

### Order
```mermaid
stateDiagram-v2
  [*] --> PENDING_PAYMENT
  PENDING_PAYMENT --> PAID: payment_intent.succeeded
  PENDING_PAYMENT --> EXPIRED: reserva expirou
  PENDING_PAYMENT --> PAYMENT_FAILED: payment_failed (pode tentar de novo até expirar)
  PAYMENT_FAILED --> PAID
  PAYMENT_FAILED --> EXPIRED
  PAID --> COMPLETED: todos sub-pedidos finalizados
  PAID --> CANCELED: todos sub-pedidos cancelados
```

### SellerOrder
```mermaid
stateDiagram-v2
  [*] --> AWAITING_PAYMENT
  AWAITING_PAYMENT --> AWAITING_SHIPMENT: pedido pago
  AWAITING_SHIPMENT --> SHIPPED: vendedor informa rastreio
  AWAITING_SHIPMENT --> CANCELED: vendedor cancela / prazo estourado
  SHIPPED --> DELIVERED: comprador confirma / auto 15 dias
  DELIVERED --> RETURN_IN_PROGRESS: devolução aprovada
  RETURN_IN_PROGRESS --> DELIVERED: devolução parcial resolvida
  RETURN_IN_PROGRESS --> REFUNDED: devolução total
  DELIVERED --> COMPLETED: 7 dias sem devolução → repasse
  CANCELED --> [*]
  REFUNDED --> [*]
  COMPLETED --> [*]
```

### ReturnRequest
`REQUESTED → APPROVED → ITEM_SHIPPED → RECEIVED → REFUNDED`; ou `REQUESTED → REJECTED` (comprador pode escalar ao admin → `ESCALATED`).

Transições são implementadas no domínio (`sellerOrder.ship(tracking)`), que rejeita transições inválidas com `InvalidStateTransitionError`. Atualizações usam *optimistic locking* (`WHERE id = ? AND status = ?`).

## 4. Índices principais

| Tabela | Índice | Uso |
|---|---|---|
| products | GIN(`search_vector`) | busca textual |
| products | GIN(`title gin_trgm_ops`) | tolerância a erro de digitação |
| products | (`status`, `category_id`, `min_price_cents`) | PLP filtrada/ordenada |
| products | (`status`, `published_at DESC`, `id DESC`) | mais novos: PLP e home |
| products | (`seller_id`, `status`) | página da loja, painel |
| product_variants | (`product_id`), (`size`), (`color`) | facetas |
| seller_orders | (`seller_id`, `status`, `created_at DESC`) | painel do vendedor |
| seller_orders | (`status`, `payout_eligible_at`) | job de repasse |
| orders | (`user_id`, `created_at DESC`) | meus pedidos |
| stock_reservations | (`status`, `expires_at`) | expiração |
| outbox_events | (`published_at`) WHERE `published_at IS NULL` | relay |

## 5. Cálculos (exemplo)

Pedido com duas lojas, cupom de plataforma de 10% (máx R$ 30) e cupom da loja A de R$ 20:

| | Loja A | Loja B |
|---|---|---|
| Subtotal itens | 20000 | 10000 |
| Cupom da loja | −2000 | 0 |
| Cupom plataforma: 10% de 28000 = 2800, rateado proporcionalmente à base | −1800 | −1000 |
| Frete | 1990 | 2490 |
| **Comprador paga** | 18190 | 11490 → total 29680 |
| Base de comissão (subtotal − cupom loja) | 18000 | 10000 |
| Comissão 12% | 2160 | 1200 |
| **Repasse** = base − comissão + frete | 17830 | 11290 |

Plataforma recebe 29680, repassa 29120, fica com 560 brutos (3360 de comissão − 2800 do cupom que ela custeou), dos quais paga a taxa do Asaas. O cupom de plataforma incide sobre a soma das bases (após cupons de loja), sem frete. Arredondamento: comissão por sub-pedido arredondada com meio centavo para cima (o `Math.round`, em inteiros: `floor((subtotal × bps + 5000) / 10000)`); resto do rateio do cupom vai para a última loja.
