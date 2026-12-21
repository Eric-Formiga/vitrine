import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createPerson, startTestApp, type TestApp, type TestPerson } from './support/admin-test-kit.js';
import { variantIds } from './support/cart-test-kit.js';
import { createAddress, FakeCheckoutGateway, fillCart, setShipping } from './support/checkout-test-kit.js';
import { createCategory, createStore, insertListedProduct } from './support/product-test-kit.js';
import { FakeStorage } from './support/storage-test-kit.js';

const BUYERS = 50;

describe('US-059 — Sem vender o que não existe, com muita gente', () => {
  let t: TestApp;
  const gateway = new FakeCheckoutGateway();
  let variantId: string;
  const buyers: { person: TestPerson; addressId: string }[] = [];

  beforeAll(async () => {
    t = await startTestApp([], { paymentGateway: gateway.asGateway(), storageGateway: new FakeStorage() });
    // Compras de verdade ao mesmo tempo: o servidor precisa estar ouvindo.
    await new Promise<void>((resolve) => (t.app.getHttpServer() as Server).listen(0, resolve));
    const categoria = await createCategory(t.prisma, 'vestidos');
    const loja = await createStore(t, 'Ana', categoria);
    await setShipping(t.prisma, loja.sellerId, { rateCents: 1590 });
    const produto = await insertListedProduct(t.prisma, loja, { slug: 'ultimo', categoryId: categoria, variants: [{ size: 'M', priceCents: 9900, stock: 1 }] });
    variantId = (await variantIds(t.prisma, produto))['M/Preto']!;
    for (let i = 0; i < BUYERS; i++) {
      const person = await createPerson(t.prisma, `Comprador${i}`);
      buyers.push({ person, addressId: await createAddress(t.prisma, person.id) });
      await fillCart(t.prisma, person.id, [{ variantId, quantity: 1 }]);
    }
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  // Dado: uma variante com 1 unidade e 50 compradores com ela no carrinho
  // Quando: os 50 iniciam o pagamento ao mesmo tempo
  // Então: exatamente 1 pedido nasce e 49 respostas são 409 OUT_OF_STOCK, com 1 reservada no fim
  // E: o script do k6 para 200 usuários virtuais está no repositório, com o modo de rodar
  it('AC-181: 50 compras ao mesmo tempo pela última unidade @spec:AC-181 @spec:US-059', async () => {
    const respostas = await Promise.all(
      buyers.map(({ person, addressId }) =>
        request(t.app.getHttpServer())
          .post('/v1/checkout')
          .set('authorization', person.auth)
          .set('idempotency-key', randomUUID())
          .send({ addressId }),
      ),
    );

    const porStatus = respostas.reduce<Record<number, number>>((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {});
    expect(porStatus).toEqual({ 201: 1, 409: BUYERS - 1 });
    expect(respostas.filter((r) => r.status === 409).every((r) => r.body.code === 'OUT_OF_STOCK')).toBe(true);
    const variante = await t.prisma.productVariant.findUniqueOrThrow({ where: { id: variantId }, select: { stock: true, reserved: true } });
    expect(variante).toEqual({ stock: 1, reserved: 1 });
    expect(await t.prisma.order.count()).toBe(1);
    expect(await t.prisma.stockReservation.count()).toBe(1);
    expect(gateway.created).toHaveLength(1);

    const k6 = await import('node:fs/promises').then((fs) => fs.readFile(new URL('../../../tests/load/checkout-last-item.js', import.meta.url), 'utf8'));
    expect(k6).toMatch(/vus:\s*200/);
    expect(k6).toContain('/v1/checkout');
  }, 120_000);
});
