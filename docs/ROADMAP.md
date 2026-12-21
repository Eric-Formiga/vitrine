# Roadmap — Vitrine

Fases incrementais: cada fase termina com algo **deployado e demonstrável**.

> **Linha de corte do portfólio.** O núcleo são as **Fases 0 a 3 + Entrega do portfólio**: é onde estão os diferenciais (checkout multi-loja sem overselling, divisão do pagamento entre lojas com repasse por Pix (Asaas), repasse, reembolso com dívida da loja). As **Fases 4 e 5 são bônus** e só começam depois que o núcleo estiver publicado e demonstrável; o que não for feito entra como "próximos passos" no README. O [PRD](PRD.md) (§4.1) continua descrevendo o escopo completo — a linha de corte define a ordem de entrega.

## Fase 0 — Fundação
- [x] Monorepo Turborepo + pnpm, configs compartilhadas (TS strict, ESLint, Prettier) — feature `fundacao`
- [x] Docker Compose (Postgres); `.env.example` — feature `fundacao`
- [x] pg-boss + flag `RUN_WORKER` + graceful shutdown — feature `fundacao`
- [x] Nest: módulo `shared` (Prisma, config com validação Zod, logger pino, filtro problem+json, health) — feature `fundacao`
- [x] Next: layout base, Tailwind, shadcn/ui, tema — feature `fundacao`
- [x] Clerk em ambos + webhook de sincronização de usuários — feature `fundacao`
- [ ] Pipeline CI (lint, typecheck, test, build) e deploy de esqueleto (Vercel + Railway + Supabase) — feature `ci-e-deploy` (em andamento: o CI roda em todo PR desde 20/12/2026; falta o deploy)
- [x] **Spike Asaas** (substitui o spike do Stripe, ADR-0011 e ADR-0012): conferência de chave Pix, Pix e cartão no sandbox, Checkout hospedado, repasse por Pix, estorno parcial, webhook com token — feature `spike-asaas` (relatório em `docs/spikes/asaas.md`)

**Pronto quando:** usuário loga em produção e aparece na tabela `users`.

## Fase 1 — Catálogo
- [x] Categorias (admin) e seed — feature `categorias`
- [x] Candidatura de vendedor + chave Pix de recebimento conferida + aprovação admin; suspensão, comissão por loja, troca da chave Pix e configuração de frete da loja; telas `/vender` e `/minha-loja` — feature `vendedores`
- [ ] CRUD de produtos, variantes e upload de imagens; ajuste rápido de estoque, moderação do admin e limpeza das imagens órfãs; telas "Meus produtos" e formulário em etapas — feature `produtos`
- [ ] PLP, PDP, página da loja e home, com cache e revalidação — feature `vitrine` (em andamento: especificada)
- [ ] Busca FTS + facetas — feature `busca` (em andamento: especificada em 20/12/2026)
- [ ] Seed com 6 lojas e ~48 produtos (8 por loja, ~4 fotos comprimidas cada) — feature `vitrine`

**Pronto quando:** visitante navega e busca produtos reais de várias lojas.

## Fase 2 — Compra
- [ ] Carrinho visitante/logado + merge — feature `carrinho` (em andamento: especificada em 20/12/2026)
- [ ] Endereços com ViaCEP; cálculo do frete por loja no carrinho (a configuração da loja vem da feature `vendedores`) — feature `carrinho`
- [ ] Checkout com reserva de estoque, idempotência e Checkout hospedado do Asaas (Pix e cartão) — feature `checkout` (em andamento: especificada em 20/12/2026)
- [ ] Webhook do Asaas, outbox + relay pg-boss, e-mails de pedido — feature `confirmacao` (especificada em 20/12/2026)
- [ ] Expiração de reservas — feature `checkout`
- [ ] Teste de concorrência k6 — feature `confirmacao`

**Pronto quando:** compra multi-loja paga no sandbox do Asaas (Pix ou cartão de teste) gera sub-pedidos e e-mails.

## Fase 3 — Pós-venda e dinheiro
- [ ] Despacho, confirmação de entrega (manual/automática), prazos
- [ ] Ledger, cálculo de comissão, job de repasse (transferências Pix para as lojas)
- [ ] Painel financeiro do vendedor (a liberar, liberado, estornos, saldo devedor)
- [ ] Cancelamentos, devoluções, reembolsos parciais, dívida da loja após o repasse
- [ ] Chargebacks

**Pronto quando:** o ciclo completo compra → entrega → repasse → devolução funciona e reconcilia com o Asaas.

## Entrega do portfólio (fecha o núcleo)
- [ ] Login de demonstração com 1 clique (comprador, vendedor e admin, com dados prontos) e instruções de pagamento de teste (Pix simulado e cartão de teste) visíveis no checkout
- [ ] E2E Playwright da jornada principal: compra multi-loja → despacho → entrega → repasse → devolução
- [ ] README com GIFs/vídeo, arquitetura, link da demo, credenciais de teste e "como rodar"
- [ ] Post técnico: "Como evitei overselling e dividi pagamentos entre vendedores"

**Pronto quando:** quem abre o link entra com 1 clique, completa uma compra multi-loja com pagamento de teste e entende a arquitetura pelo README em poucos minutos.

---

**✂ Linha de corte** — daqui para baixo é bônus.

---

## Fase 4 (bônus) — Engajamento e operação
- [ ] Cupons (plataforma e loja)
- [ ] Avaliações e wishlist
- [ ] Painel admin completo (moderação, métricas, auditoria)
- [ ] Dashboard de métricas do vendedor
- [ ] LGPD (exportação/exclusão, banner de cookies)

## Fase 5 (bônus) — Polimento
- [ ] E2E Playwright das demais jornadas + axe
- [ ] Lighthouse CI com metas do PRD
- [ ] Sentry + OpenTelemetry + painel Grafana
- [ ] SEO (sitemap, JSON-LD, OG images)

## Definição de pronto (por funcionalidade)
- Critérios de aceite da spec atendidos, com prova: `onp-spec audit --ci` sai com código 0 (specs executáveis em `.spec/features/`)
- Testes unitários/integração dos casos de uso
- Endpoint documentado no OpenAPI e cliente regenerado
- Estados de loading, vazio e erro na UI; acessível por teclado
- Logs e erros observáveis
- CI verde
