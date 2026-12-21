import { randomUUID } from 'node:crypto';

import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { shipDeadline } from '../src/modules/checkout/domain/business-days.js';
import { createPerson, startTestApp, type TestApp, type TestPerson } from './support/admin-test-kit.js';
import { asaasPayment, FakeAsaas, notifyAsaas, WEBHOOK_TOKEN } from './support/asaas-webhook-kit.js';
import { variantIds } from './support/cart-test-kit.js';
import { createAddress, fillCart, setShipping, wipeOrders } from './support/checkout-test-kit.js';
import { createCategory, createStore, insertListedProduct } from './support/product-test-kit.js';
import { FakeStorage } from './support/storage-test-kit.js';

describe('US-055 e US-060 — O pagamento confirmado vira pedido pago, e o comprador o vê', () => {
  let t: TestApp;
  const asaas = new FakeAsaas();
  let dani: TestPerson;
  let address: string;
  const v: Record<string, string> = {};

  beforeAll(async () => {
    t = await startTestApp([], { paymentGateway: asaas.asGateway(), storageGateway: new FakeStorage(), env: { ASAAS_WEBHOOK_TOKEN: WEBHOOK_TOKEN, RUN_WORKER: 'false' } });
    const categoria = await createCategory(t.prisma, 'vestidos');
    const ana = await createStore(t, 'Ana', categoria);
    const bruno = await createStore(t, 'Bruno', categoria);
    await setShipping(t.prisma, ana.sellerId, { rateCents: 1590 });
    await setShipping(t.prisma, bruno.sellerId, { rateCents: 2000 });
    const vestido = await insertListedProduct(t.prisma, ana, { slug: 'vestido', categoryId: categoria, variants: [{ size: 'M', priceCents: 10000, stock: 5 }, { size: 'G', priceCents: 10000, stock: 5 }] });
    const saia = await insertListedProduct(t.prisma, bruno, { slug: 'saia', categoryId: categoria, variants: [{ size: 'P', priceCents: 5000, stock: 5 }] });
    const ids = await variantIds(t.prisma, vestido);
    Object.assign(v, { vestido: ids['M/Preto'], outro: ids['G/Preto'], saia: (await variantIds(t.prisma, saia))['P/Preto'] });
    dani = await createPerson(t.prisma, 'Dani');
    address = await createAddress(t.prisma, dani.id);
  });

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    asaas.payments.clear();
    await t.prisma.outboxEvent.deleteMany();
    await wipeOrders(t.prisma);
    await t.prisma.cartItem.deleteMany();
    await t.prisma.productVariant.updateMany({ data: { stock: 5, reserved: 0 } });
  });

  /** Pedido de duas lojas pelo checkout: 1 vestido da Ana e 2 saias do Bruno. */
  async function placeOrder(): Promise<{ id: string; total: number }> {
    await fillCart(t.prisma, dani.id, [{ variantId: v.vestido!, quantity: 1 }, { variantId: v.saia!, quantity: 2 }]);
    const res = await request(t.app.getHttpServer()).post('/v1/checkout').set('authorization', dani.auth).set('idempotency-key', randomUUID()).send({ addressId: address });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const order = await t.prisma.order.findUniqueOrThrow({ where: { id: res.body.orderId }, select: { grandTotalCents: true } });
    return { id: res.body.orderId, total: order.grandTotalCents };
  }

  const stockOf = async (variantId: string) => t.prisma.productVariant.findUniqueOrThrow({ where: { id: variantId }, select: { stock: true, reserved: true } });
  const orderOf = (id: string) => t.prisma.order.findUniqueOrThrow({ where: { id }, include: { sellerOrders: true, reservations: true, payment: true } });

  async function pay(orderId: string, total: number, event = 'PAYMENT_RECEIVED', overrides = {}) {
    const payment = asaasPayment(orderId, total, overrides);
    asaas.payments.set(payment.id, payment);
    const res = await notifyAsaas(t, randomUUID(), event, payment.id);
    expect(res.status).toBe(200);
    return payment;
  }

  // Dado: um pedido PENDING_PAYMENT com duas lojas e o Checkout criado
  // Quando: chega PAYMENT_RECEIVED e a reconsulta confirma, com o pedido na referência
  // Então: pedido PAID, pagamento gravado, sub-pedidos aguardando envio com o prazo de 3 dias úteis
  // E: reservas confirmadas, estoque baixado e o carrinho sem o que foi comprado
  it('AC-172: pedido pago pelo aviso do Asaas @spec:AC-172 @spec:US-055', async () => {
    const { id, total } = await placeOrder();
    // Depois de pagar, a pessoa pôs outra coisa no carrinho, em outra aba: isso fica.
    await fillCart(t.prisma, dani.id, [{ variantId: v.outro!, quantity: 1 }]);

    const payment = await pay(id, total);

    const order = await orderOf(id);
    expect(order.status).toBe('PAID');
    expect(order.paidAt).not.toBeNull();
    expect(order.payment).toMatchObject({ asaasPaymentId: payment.id, status: 'RECEIVED', billingType: 'PIX', netAmountCents: total - 99 });
    expect(order.payment!.receivedAt).not.toBeNull();
    for (const so of order.sellerOrders) {
      expect(so.status).toBe('AWAITING_SHIPMENT');
      expect(so.shipDeadlineAt).toEqual(shipDeadline(order.paidAt!));
    }
    expect(order.reservations.map((r) => r.status)).toEqual(['COMMITTED', 'COMMITTED']);
    expect(await stockOf(v.vestido!)).toEqual({ stock: 4, reserved: 0 });
    expect(await stockOf(v.saia!)).toEqual({ stock: 3, reserved: 0 });
    const carrinho = await t.prisma.cartItem.findMany({ where: { cart: { userId: dani.id } }, select: { variantId: true } });
    expect(carrinho).toEqual([{ variantId: v.outro }]);
    const eventos = await t.prisma.outboxEvent.findMany();
    expect(eventos.map((e) => [e.type, e.aggregateId])).toEqual([['OrderPaid', id]]);
  });

  // Dado: um pedido já pago
  // Quando: o aviso se repete, chega um antigo depois do novo, ou um que a reconsulta não confirma
  // Então: nada muda: o estoque baixa uma vez só e o pedido não volta
  // E: valor diferente do total não marca nada como pago
  it('AC-173: aviso repetido, fora de ordem ou mentiroso não muda nada @spec:AC-173', async () => {
    const { id, total } = await placeOrder();
    const payment = await pay(id, total, 'PAYMENT_CONFIRMED', { method: 'CREDIT_CARD', status: 'CONFIRMED', receivedOn: null });
    expect((await orderOf(id)).payment).toMatchObject({ status: 'CONFIRMED', billingType: 'CREDIT_CARD' });
    const confirmadoEm = (await orderOf(id)).payment!.confirmedAt;
    expect(confirmadoEm).not.toBeNull();

    // O mesmo aviso de novo (mesmo id) e o mesmo pagamento num aviso novo.
    const eventId = randomUUID();
    await notifyAsaas(t, eventId, 'PAYMENT_CONFIRMED', payment.id);
    await notifyAsaas(t, eventId, 'PAYMENT_CONFIRMED', payment.id);
    await notifyAsaas(t, randomUUID(), 'PAYMENT_CONFIRMED', payment.id);
    expect(await stockOf(v.saia!)).toEqual({ stock: 3, reserved: 0 });
    expect(await t.prisma.outboxEvent.count()).toBe(1);

    // O cartão vira RECEIVED; depois chega um aviso antigo e a reconsulta, atrasada, diz CONFIRMED.
    await pay(id, total, 'PAYMENT_RECEIVED', { method: 'CREDIT_CARD', status: 'RECEIVED' });
    await pay(id, total, 'PAYMENT_CONFIRMED', { method: 'CREDIT_CARD', status: 'CONFIRMED' });
    const pago = await orderOf(id);
    expect([pago.status, pago.payment!.status]).toEqual(['PAID', 'RECEIVED']);
    // O RECEIVED não apaga quando o cartão foi confirmado.
    expect(pago.payment!.confirmedAt).toEqual(confirmadoEm);
    expect(pago.payment!.receivedAt).not.toBeNull();
    expect(await stockOf(v.vestido!)).toEqual({ stock: 4, reserved: 0 });

    // Outro pedido: o aviso diz pago, mas a reconsulta diz que ainda não.
    await t.prisma.cartItem.deleteMany();
    const segundo = await placeOrder();
    await pay(segundo.id, segundo.total, 'PAYMENT_RECEIVED', { status: 'PENDING', receivedOn: null, confirmedOn: null });
    expect((await orderOf(segundo.id)).status).toBe('PENDING_PAYMENT');

    // Valor diferente do total: não marca.
    await pay(segundo.id, segundo.total, 'PAYMENT_RECEIVED', { id: 'pay_valor_errado', amountCents: segundo.total - 1 });
    const naoPago = await orderOf(segundo.id);
    expect([naoPago.status, naoPago.payment!.asaasPaymentId]).toEqual(['PENDING_PAYMENT', null]);
    expect(naoPago.reservations.every((r) => r.status === 'ACTIVE')).toBe(true);

    // Pedido cujas reservas já voltaram (o Asaas falhou ao criar, T-046): pagar venderia sem estoque.
    await t.prisma.$executeRaw`UPDATE orders SET status = 'PAYMENT_FAILED' WHERE id = ${segundo.id}::uuid`;
    await t.prisma.$executeRaw`UPDATE stock_reservations SET status = 'RELEASED' WHERE order_id = ${segundo.id}::uuid`;
    await t.prisma.productVariant.update({ where: { id: v.saia! }, data: { reserved: 0 } });
    await pay(segundo.id, segundo.total, 'PAYMENT_RECEIVED', { id: 'pay_sem_reserva' });
    expect((await orderOf(segundo.id)).status).toBe('PAYMENT_FAILED');
    expect(await stockOf(v.saia!)).toEqual({ stock: 3, reserved: 0 });
  });

  // Dado: um pedido pago com duas lojas
  // Quando: o comprador consulta a situação
  // Então: além da situação, os sub-pedidos por loja com os itens, o frete e o prazo de envio
  // E: o carrinho aparece vazio no site
  it('AC-182: a situação do pedido pago traz o que veio de cada loja @spec:AC-182 @spec:US-060', async () => {
    const { id, total } = await placeOrder();
    await pay(id, total);

    const res = await request(t.app.getHttpServer()).get(`/v1/checkout/${id}/status`).set('authorization', dani.auth);

    expect(res.status).toBe(200);
    const pedido = await orderOf(id);
    const prazo = shipDeadline(pedido.paidAt!).toISOString();
    expect(res.body).toMatchObject({ status: 'PAID', paidAt: pedido.paidAt!.toISOString(), totalCents: total, checkoutUrl: null });
    expect(res.body.stores).toEqual([
      {
        storeName: 'Loja Ana',
        items: [{ title: expect.any(String), variantLabel: 'M / Preto', imageUrl: expect.stringMatching('^https://'), quantity: 1, unitPriceCents: 10000, totalCents: 10000 }],
        subtotalCents: 10000,
        shippingCents: 1590,
        shipDeadlineAt: prazo,
      },
      {
        storeName: 'Loja Bruno',
        items: [{ title: expect.any(String), variantLabel: 'P / Preto', imageUrl: expect.stringMatching('^https://'), quantity: 2, unitPriceCents: 5000, totalCents: 10000 }],
        subtotalCents: 10000,
        shippingCents: 2000,
        shipDeadlineAt: prazo,
      },
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(/Rua|01310|zipCode|street/);

    const carrinho = await request(t.app.getHttpServer()).get('/v1/cart').set('authorization', dani.auth);
    expect(carrinho.body).toMatchObject({ itemCount: 0, groups: [] });
  });

  // Dado: um pedido PENDING_PAYMENT dentro do prazo
  // Quando: chega o aviso de cartão recusado e a reconsulta confirma a recusa
  // Então: PAYMENT_FAILED, com as reservas mantidas e o mesmo link para tentar de novo
  // E: um pagamento confirmado depois, no prazo, marca o pedido como pago
  it('AC-174: cartão recusado, e depois pago no mesmo link @spec:AC-174', async () => {
    const { id, total } = await placeOrder();
    await pay(id, total, 'PAYMENT_CREDIT_CARD_CAPTURE_REFUSED', { method: 'CREDIT_CARD', status: 'PENDING', receivedOn: null, confirmedOn: null });

    const recusado = await orderOf(id);
    expect(recusado.status).toBe('PAYMENT_FAILED');
    expect(recusado.reservations.every((r) => r.status === 'ACTIVE')).toBe(true);
    const situacao = await request(t.app.getHttpServer()).get(`/v1/checkout/${id}/status`).set('authorization', dani.auth);
    expect(situacao.body).toMatchObject({ status: 'PAYMENT_FAILED', checkoutUrl: recusado.payment!.checkoutUrl });

    await pay(id, total, 'PAYMENT_CONFIRMED', { id: 'pay_segunda_tentativa', method: 'CREDIT_CARD', status: 'CONFIRMED', receivedOn: null });
    expect((await orderOf(id)).status).toBe('PAID');
  });
});
