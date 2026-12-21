# Testes de carga

## Corrida pelo último item (`checkout-last-item.js`)

Prova que a reserva de estoque não vende a mesma unidade duas vezes com muita gente ao mesmo tempo (RNF-4, AC-181). A versão com 50 compradores roda na suíte (`apps/api/test/checkout-race.e2e-spec.ts`); esta, com 200 usuários virtuais, roda à mão contra a API local.

### Preparar

1. Suba o banco e a API: `pnpm db:up` e `pnpm --filter @vitrine/api dev`.
2. Crie uma variante com `stock = 1` e 200 compradores, cada um com um endereço e essa variante no carrinho.
3. Gere um token de sessão do Clerk de desenvolvimento para cada comprador e monte `tests/load/buyers.json`:

   ```json
   [{ "token": "<sessão>", "addressId": "<uuid do endereço>" }]
   ```

   O arquivo tem tokens: ele está no `.gitignore` e nunca vai para o repositório.
4. Suba o limite de pedidos por IP só nesta rodada: `RATE_LIMIT_PER_MINUTE=1000` no `.env` da API. Os 200 pedidos saem da mesma máquina.

### Rodar

```bash
k6 run tests/load/checkout-last-item.js            # BUYERS_FILE e API_URL mudam os padrões
```

Passa quando `pedidos_criados` é exatamente 1 e todos os checks passam: cada resposta é 201 ou 409 `OUT_OF_STOCK`. Confira também no banco: `reserved = 1` na variante e 1 pedido.
