import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { IDEMPOTENCY_STORE, type IdempotencyStore, ORDER_REPOSITORY, type OrderRepository } from '../src/modules/checkout/application/order.repository.js';
import { requestHashOf } from '../src/modules/checkout/domain/idempotency.js';
import { PaymentProviderError } from '../src/modules/payments/domain/payment-errors.js';
import { createPerson, startTestApp, type TestApp, type TestPerson } from './support/admin-test-kit.js';
import { checkoutApi, createAddress, FakeCheckoutGateway, fillCart, setShipping, wipeOrders } from './support/checkout-test-kit.js';
import { createCategory, createStore, insertListedProduct, type TestStore } from './support/product-test-kit.js';
import { variantIds } from './support/cart-test-kit.js';
import { FakeStorage } from './support/storage-test-kit.js';

describe('US-052 — O comprador acompanha o pedido, e o Asaas fora do ar não prende o estoque', () => {
  let t: TestApp;
  const gateway = new FakeCheckoutGateway();
  let checkout: ReturnType<typeof checkoutApi>;
  let ana: TestStore;
  let vestidos: string;
  let dani: TestPerson;
  let eva: TestPerson;
  let daniAddress: string;
  let evaAddress: string;
  const v: Record<string, string> = {};

  beforeAll(async () => {
    t = await startTestApp([], { paymentGateway: gateway.asGateway(), storageGateway: new FakeStorage(), env: { RUN_WORKER: 'false' } });
    await new Promise<void>((resolve) => (t.app.getHttpServer() as Server).listen(0, resolve));
    checkout = checkoutApi(t);
    vestidos = await createCategory(t.prisma, 'vestidos');
    ana = await createStore(t, 'Ana', vestidos);
    await setShipping(t.prisma, ana.sellerId, { rateCents: 1590 });
    dani = await createPerson(t.prisma, 'Dani');
    eva = await createPerson(t.prisma, 'Eva');
    daniAddress = await createAddress(t.prisma, dani.id);
    evaAddress = await createAddress(t.prisma, eva.id);
  });

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    gateway.reset();
    await wipeOrders(t.prisma);
    await t.prisma.$executeRaw`DELETE FROM idempotency_keys`;
    await t.prisma.cartItem.deleteMany();
    await t.prisma.cart.deleteMany();
    await t.prisma.productImage.deleteMany();
    await t.prisma.productVariant.deleteMany();
    await t.prisma.product.deleteMany();
    const vestido = await insertListedProduct(t.prisma, ana, {
      slug: 'vestido', title: 'Vestido Midi', categoryId: vestidos,
      variants: [{ size: 'P', priceCents: 10000, stock: 10 }, { size: 'M', priceCents: 12000, stock: 10 }],
    });
    const a = await variantIds(t.prisma, vestido);
    Object.assign(v, { p: a['P/Preto'], m: a['M/Preto'] });
  });

  const reservedOf = async (variantId: string) => (await t.prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).reserved;
  const keyRows = () => t.prisma.$queryRaw<{ key: string }[]>`SELECT key FROM idempotency_keys ORDER BY created_at`;
  const comDani = (key?: string | null) => checkout.start({ auth: dani.auth }, { addressId: daniAddress }, key);
  const statusOf = (auth: string | undefined, orderId: string) => {
    const req = request(t.app.getHttpServer()).get(`/v1/checkout/${orderId}/status`);
    return auth ? req.set('authorization', auth) : req;
  };
  const asaasForaDoAr = () => {
    gateway.onCreate = () => Promise.reject(new PaymentProviderError(503, ['Serviço indisponível']));
  };

  // Dado: o Asaas fora do ar na hora de criar a página de pagamento
  // Quando: a Dani inicia o pagamento
  // Então: 502 PAYMENT_PROVIDER_UNAVAILABLE, o pedido fica PAYMENT_FAILED e as reservas são liberadas (nada fica preso)
  // E: o carrinho continua como estava e a chave de idempotência fica livre
  it('AC-164: o Asaas fora do ar é 502, o pedido PAYMENT_FAILED e o estoque solto @spec:AC-164 @spec:US-051', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 2 }, { variantId: v.m!, quantity: 1 }]);
    asaasForaDoAr();

    const res = await comDani('queda');

    expect([res.status, res.body.code]).toEqual([502, 'PAYMENT_PROVIDER_UNAVAILABLE']);
    const pedido = await t.prisma.order.findFirstOrThrow({ include: { reservations: true, payment: true } });
    expect(pedido).toMatchObject({ status: 'PAYMENT_FAILED', payment: null });
    expect(pedido.reservations.map((r) => r.status)).toEqual(['RELEASED', 'RELEASED']);
    expect(await reservedOf(v.p!)).toBe(0);
    expect(await reservedOf(v.m!)).toBe(0);
    expect(await t.prisma.cartItem.count()).toBe(2);
    expect(await keyRows()).toEqual([]);
    expect(res.body.detail).not.toContain('503');
  });

  // Dado: o pedido falhou por queda do Asaas
  // Quando: a Dani tenta de novo, com outra chave, com o Asaas de volta
  // Então: nasce outro pedido normalmente (o falho não é reaproveitado) e só ele segura estoque
  // E: a chave da tentativa que falhou ficou livre: usada de novo, devolve esse mesmo pedido novo
  it('AC-164: uma nova tentativa, com outra chave, cria outro pedido @spec:AC-164', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 2 }]);
    asaasForaDoAr();
    const falha = await comDani('k1');
    expect(falha.status).toBe(502);
    gateway.onCreate = null;

    const outraChave = await comDani('k2');

    expect(outraChave.status, JSON.stringify(outraChave.body)).toBe(201);
    expect(outraChave.body.number).toBe('VT-000002');
    expect(await reservedOf(v.p!)).toBe(2);
    const pedidos = await t.prisma.order.findMany({ orderBy: { number: 'asc' }, select: { number: true, status: true } });
    expect(pedidos).toEqual([
      { number: 'VT-000001', status: 'PAYMENT_FAILED' },
      { number: 'VT-000002', status: 'PENDING_PAYMENT' },
    ]);

    const chaveLivre = await comDani('k1');
    expect(chaveLivre.body).toEqual(outraChave.body);
    expect(await t.prisma.order.count()).toBe(2);
  });

  // Dado: a Eva com 1 unidade reservada e a Dani com 2, na mesma variante; o Asaas cai para a Dani
  // Então: só as 2 da Dani são soltas: a reserva da Eva continua
  it('AC-164: libera só as reservas do pedido que falhou @spec:AC-164', async () => {
    await fillCart(t.prisma, eva.id, [{ variantId: v.p!, quantity: 1 }]);
    expect((await checkout.start({ auth: eva.auth }, { addressId: evaAddress })).status).toBe(201);
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 2 }]);
    let reservadoNaQueda = -1;
    gateway.onCreate = async () => {
      reservadoNaQueda = await reservedOf(v.p!);
      throw new PaymentProviderError(503, ['Serviço indisponível']);
    };

    expect((await comDani()).status).toBe(502);

    expect(reservadoNaQueda).toBe(3);
    expect(await reservedOf(v.p!)).toBe(1);
    const daEva = await t.prisma.order.findFirstOrThrow({ where: { userId: eva.id }, include: { reservations: true } });
    expect([daEva.status, daEva.reservations[0]!.status]).toEqual(['PENDING_PAYMENT', 'ACTIVE']);
  });

  // Dado: o Checkout foi criado no Asaas, mas gravar o pagamento falhou (aqui, um id repetido)
  // Quando: a Dani inicia o pagamento
  // Então: o Checkout é cancelado no Asaas, o pedido fica PAYMENT_FAILED e as reservas são soltas (ninguém paga num Checkout sem registro)
  // E: se o cancelamento também falhar, o resultado para a pessoa é o mesmo
  it('AC-164: Checkout sem registro é cancelado e o pedido falha @spec:AC-164', async () => {
    await fillCart(t.prisma, eva.id, [{ variantId: v.m!, quantity: 1 }]);
    expect((await checkout.start({ auth: eva.auth }, { addressId: evaAddress })).status).toBe(201);
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    gateway.nextCheckoutId = 'chk_teste_1';

    const res = await comDani('sem-registro');

    expect(res.status).toBe(500);
    expect(gateway.canceled).toEqual(['chk_teste_1']);
    const pedido = await t.prisma.order.findFirstOrThrow({ where: { userId: dani.id }, include: { payment: true } });
    expect([pedido.status, pedido.payment]).toEqual(['PAYMENT_FAILED', null]);
    expect(await reservedOf(v.p!)).toBe(0);
    expect((await keyRows()).map((r) => r.key)).not.toContain('sem-registro');

    gateway.failCancel = true;
    gateway.nextCheckoutId = 'chk_teste_1';
    const semCancelar = await comDani('sem-registro-2');
    expect(semCancelar.status).toBe(500);
    expect(await reservedOf(v.p!)).toBe(0);
    expect(await t.prisma.order.count({ where: { userId: dani.id, status: 'PAYMENT_FAILED' } })).toBe(2);
  });

  // Dado: um pedido que já foi pago
  // Quando: a compensação roda para ele
  // Então: nada é desfeito (só pedido aguardando pagamento é mexido), e repetir a compensação não solta o estoque duas vezes
  it('AC-164: a compensação não desfaz um pedido que já foi pago @spec:AC-164', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 2 }]);
    const res = await comDani('pago');
    await t.prisma.order.update({ where: { id: res.body.orderId }, data: { status: 'PAID', paidAt: new Date() } });
    const orders = t.app.get<OrderRepository>(ORDER_REPOSITORY);

    expect(await orders.failPayment(res.body.orderId)).toBe(false);

    expect((await t.prisma.order.findUniqueOrThrow({ where: { id: res.body.orderId } })).status).toBe('PAID');
    expect(await reservedOf(v.p!)).toBe(2);
    expect((await t.prisma.stockReservation.findFirstOrThrow()).status).toBe('ACTIVE');
    // E repetir a compensação num pedido que já falhou não solta duas vezes.
    await t.prisma.order.update({ where: { id: res.body.orderId }, data: { status: 'PENDING_PAYMENT' } });
    expect(await orders.failPayment(res.body.orderId)).toBe(true);
    await t.prisma.order.update({ where: { id: res.body.orderId }, data: { status: 'PENDING_PAYMENT' } });
    expect(await orders.failPayment(res.body.orderId)).toBe(true);
    expect(await reservedOf(v.p!)).toBe(0);
  });

  // Sugestão do Revisor (T-044): soltar as reservas travando as variantes na mesma ordem de id da reserva
  // Dado: um pedido com duas variantes, e uma outra transação que (como a reserva de um checkout) trava a de
  //        id menor e só depois pede a de id maior
  // Quando: a compensação roda no meio dessa outra transação
  // Então: as duas se entendem, sem deadlock: a compensação espera a menor, e a outra consegue pegar a maior
  it('AC-164: a compensação trava as variantes na ordem de id, como a reserva @spec:AC-164', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }, { variantId: v.m!, quantity: 1 }]);
    const criado = await comDani();
    const [menor, maior] = [v.p!, v.m!].sort();
    const orders = t.app.get<OrderRepository>(ORDER_REPOSITORY);
    let compensacao: Promise<boolean> = Promise.resolve(false);

    await t.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '500ms'`;
      await tx.$executeRaw`UPDATE product_variants SET stock = stock WHERE id = ${menor}::uuid`;
      compensacao = orders.failPayment(criado.body.orderId);
      await new Promise((resolve) => setTimeout(resolve, 300));
      // Na ordem inversa, a compensação já teria a variante maior e esta linha esperaria por ela (deadlock).
      await tx.$executeRaw`UPDATE product_variants SET stock = stock WHERE id = ${maior}::uuid`;
    });

    expect(await compensacao).toBe(true);
    expect(await reservedOf(v.p!)).toBe(0);
    expect(await reservedOf(v.m!)).toBe(0);
  });

  // Dado: um pedido da Dani aguardando o pagamento
  // Quando: ela consulta a situação
  // Então: PENDING_PAYMENT, com o número, o vencimento da reserva e a página de pagamento; sem cache
  it('AC-166: a situação do pedido, com a página de pagamento enquanto ela vale @spec:AC-166 @spec:US-052', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    const criado = await comDani();

    const res = await statusOf(dani.auth, criado.body.orderId);

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({
      orderId: criado.body.orderId,
      number: 'VT-000001',
      status: 'PENDING_PAYMENT',
      expiresAt: criado.body.expiresAt,
      checkoutUrl: criado.body.checkoutUrl,
      paidAt: null,
      totalCents: (await t.prisma.order.findUniqueOrThrow({ where: { id: criado.body.orderId } })).grandTotalCents,
      // Antes de pagar, nada dos sub-pedidos (AC-182).
      stores: null,
    });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  // Dado: o mesmo pedido em cada situação, e com a reserva vencida
  // Então: a página de pagamento só aparece aguardando o pagamento (ou na tentativa falha) e dentro da reserva
  it('AC-166: pago, expirado, vencido ou falho: a página de pagamento some @spec:AC-166', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    const { body: criado } = await comDani();
    const ver = async () => (await statusOf(dani.auth, criado.orderId)).body;

    for (const status of ['PAID', 'EXPIRED', 'COMPLETED', 'CANCELED'] as const) {
      await t.prisma.order.update({ where: { id: criado.orderId }, data: { status } });
      expect(await ver(), status).toMatchObject({ status, checkoutUrl: null });
    }
    await t.prisma.order.update({ where: { id: criado.orderId }, data: { status: 'PAYMENT_FAILED' } });
    expect(await ver()).toMatchObject({ status: 'PAYMENT_FAILED', checkoutUrl: criado.checkoutUrl });

    await t.prisma.order.update({ where: { id: criado.orderId }, data: { status: 'PENDING_PAYMENT' } });
    await t.prisma.$executeRaw`UPDATE orders SET reservation_expires_at = now() - interval '1 minute'`;
    expect(await ver()).toMatchObject({ status: 'PENDING_PAYMENT', checkoutUrl: null });
  });

  // Dado: o pedido que falhou por queda do Asaas (nunca teve página de pagamento)
  // Então: PAYMENT_FAILED e sem página
  it('AC-166: pedido que falhou ao criar o Checkout não tem página de pagamento @spec:AC-166 @spec:AC-164', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    asaasForaDoAr();
    await comDani();
    const pedido = await t.prisma.order.findFirstOrThrow();

    const res = await statusOf(dani.auth, pedido.id);

    expect(res.body).toMatchObject({ status: 'PAYMENT_FAILED', number: 'VT-000001', checkoutUrl: null });
  });

  // Dado: um pedido da Dani, um que não existe e um id que nem é UUID
  // Quando: a Eva (e quem não está logado) pergunta
  // Então: 404 ORDER_NOT_FOUND para o de outra pessoa e o inexistente, iguais; 401 sem login
  it('AC-166: o pedido de outra pessoa é 404 ORDER_NOT_FOUND @spec:AC-166', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    const { body: criado } = await comDani();

    const deOutra = await statusOf(eva.auth, criado.orderId);
    const inexistente = await statusOf(eva.auth, randomUUID());
    const donoLe = await statusOf(dani.auth, criado.orderId);

    expect([deOutra.status, deOutra.body.code]).toEqual([404, 'ORDER_NOT_FOUND']);
    expect([inexistente.status, inexistente.body.code]).toEqual([404, 'ORDER_NOT_FOUND']);
    expect(deOutra.body.detail).toBe(inexistente.body.detail);
    expect(JSON.stringify(deOutra.body)).not.toContain(criado.number);
    expect(JSON.stringify(deOutra.body)).not.toContain('asaas');
    expect(donoLe.status).toBe(200);
    expect((await statusOf(eva.auth, 'nao-e-uuid')).status).toBe(404);
    expect((await statusOf(undefined, criado.orderId)).status).toBe(401);
  });

  // Sugestão do Revisor (T-045): a retomada da chave tem dono
  // Dado: uma requisição que parou no meio, e outra que retomou a chave abandonada
  // Quando: a primeira (ainda viva) falha e tenta soltar a chave, ou termina e tenta guardar a resposta
  // Então: nada muda na chave da segunda: só o dono atual guarda ou solta; uma terceira requisição continua esperando
  it('AC-162: só o dono atual da chave a guarda ou solta @spec:AC-162', async () => {
    const store = t.app.get<IdempotencyStore>(IDEMPOTENCY_STORE);
    const hash = requestHashOf({ addressId: daniAddress });
    const resposta = { orderId: randomUUID(), number: 'VT-000042', checkoutUrl: 'https://sandbox.asaas.com/x', expiresAt: '2026-12-20T12:00:00.000Z' };
    const rows = () => t.prisma.$queryRaw<{ claimId: string; response: unknown }[]>`
      SELECT claim_id AS "claimId", response FROM idempotency_keys WHERE user_id = ${dani.id}::uuid AND key = 'dono'`;

    const primeira = await store.claim(dani.id, 'dono', hash);
    if (primeira.kind !== 'claimed') throw new Error('esperava a posse da chave');
    await t.prisma.$executeRaw`UPDATE idempotency_keys SET created_at = now() - interval '3 minutes' WHERE key = 'dono'`;
    const segunda = await store.claim(dani.id, 'dono', hash);
    if (segunda.kind !== 'claimed') throw new Error('esperava a retomada');
    expect(segunda.claimId).not.toBe(primeira.claimId);

    await store.release(dani.id, 'dono', primeira.claimId);
    expect(await rows()).toEqual([{ claimId: segunda.claimId, response: null }]);
    expect((await store.claim(dani.id, 'dono', hash)).kind).toBe('busy');

    await store.complete(dani.id, 'dono', primeira.claimId, resposta);
    expect(await rows()).toEqual([{ claimId: segunda.claimId, response: null }]);

    await store.complete(dani.id, 'dono', segunda.claimId, resposta);
    expect(await rows()).toEqual([{ claimId: segunda.claimId, response: resposta }]);
    expect(await store.claim(dani.id, 'dono', hash)).toEqual({ kind: 'replay', response: resposta });

    // E o dono atual solta a própria chave quando a requisição é recusada.
    const outra = await store.claim(dani.id, 'outra', hash);
    if (outra.kind !== 'claimed') throw new Error('esperava a posse da chave');
    await store.release(dani.id, 'outra', outra.claimId);
    expect((await store.claim(dani.id, 'outra', hash)).kind).toBe('claimed');
  });

  // Sugestão do Revisor (T-045): não devolver uma página de pagamento a poucos segundos de vencer
  // Dado: um pedido pendente com a reserva a 90 segundos de vencer, e outro com 3 minutos
  // Quando: a Dani inicia o pagamento de novo, com outra chave
  // Então: o de 90 s não é reaproveitado (nasce outro pedido); o de 3 min é
  it('AC-163: pedido pendente quase vencendo não é reaproveitado (folga de 2 minutos) @spec:AC-163', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    const primeiro = await comDani('f1');
    await t.prisma.$executeRaw`UPDATE orders SET reservation_expires_at = now() + interval '3 minutes'`;
    const reaproveitado = await comDani('f2');
    expect(reaproveitado.body.orderId).toBe(primeiro.body.orderId);

    await t.prisma.$executeRaw`UPDATE orders SET reservation_expires_at = now() + interval '90 seconds'`;
    const novo = await comDani('f3');
    expect(novo.status, JSON.stringify(novo.body)).toBe(201);
    expect(novo.body.orderId).not.toBe(primeiro.body.orderId);
  });
});
