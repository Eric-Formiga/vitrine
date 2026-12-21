import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  CHECKOUT_READER,
  type CheckoutReader,
  IDEMPOTENCY_STORE,
  type IdempotencyStore,
  ORDER_REPOSITORY,
  type OrderRepository,
} from '../src/modules/checkout/application/order.repository.js';
import { StartCheckoutUseCase } from '../src/modules/checkout/application/start-checkout.use-case.js';
import { InsufficientStockError, ItemUnavailableError, PriceChangedError } from '../src/modules/checkout/domain/checkout-errors.js';
import { JOB_QUEUE, type JobQueue } from '../src/shared/queue/job-queue.port.js';
import { fingerprintOf, type OrderDraft } from '../src/modules/checkout/domain/order.js';
import { createPerson, startTestApp, type TestApp, type TestPerson } from './support/admin-test-kit.js';
import { cartApi, variantIds } from './support/cart-test-kit.js';
import { checkoutApi, createAddress, FakeCheckoutGateway, fillCart, setShipping, wipeOrders } from './support/checkout-test-kit.js';
import { createCategory, createStore, insertListedProduct, type TestStore } from './support/product-test-kit.js';
import { FakeStorage } from './support/storage-test-kit.js';

describe('US-051 — O comprador transforma o carrinho num pedido', () => {
  let t: TestApp;
  const gateway = new FakeCheckoutGateway();
  const storage = new FakeStorage();
  let checkout: ReturnType<typeof checkoutApi>;
  let ana: TestStore;
  let bruno: TestStore;
  let carla: TestStore;
  let dani: TestPerson;
  let eva: TestPerson;
  let daniAddress: string;
  let evaAddress: string;
  let vestidos: string;
  /** Variantes: vestido da Ana (P, M), saia do Bruno, blusa da Carla (sem frete). */
  const v: Record<string, string> = {};

  beforeAll(async () => {
    t = await startTestApp([], { paymentGateway: gateway.asGateway(), storageGateway: storage, env: { RUN_WORKER: 'false' } });
    // Várias compras de verdade ao mesmo tempo: o servidor precisa estar ouvindo.
    await new Promise<void>((resolve) => (t.app.getHttpServer() as Server).listen(0, resolve));
    checkout = checkoutApi(t);
    vestidos = await createCategory(t.prisma, 'vestidos');
    ana = await createStore(t, 'Ana', vestidos);
    bruno = await createStore(t, 'Bruno', vestidos);
    carla = await createStore(t, 'Carla', vestidos);
    await setShipping(t.prisma, ana.sellerId, { rateCents: 1590 });
    await setShipping(t.prisma, bruno.sellerId, { rateCents: 2000, freeAboveCents: 4000 });
    // A Carla não configurou o frete.
    await t.prisma.seller.update({ where: { id: bruno.sellerId }, data: { commissionBps: 1500 } });
    dani = await createPerson(t.prisma, 'Dani');
    eva = await createPerson(t.prisma, 'Eva');
    daniAddress = await createAddress(t.prisma, dani.id);
    evaAddress = await createAddress(t.prisma, eva.id, { recipientName: 'Eva Lima' });
  });

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    gateway.reset();
    await wipeOrders(t.prisma);
    await t.prisma.cartItem.deleteMany();
    await t.prisma.cart.deleteMany();
    await t.prisma.productImage.deleteMany();
    await t.prisma.productVariant.deleteMany();
    await t.prisma.product.deleteMany();
    const vestido = await insertListedProduct(t.prisma, ana, {
      slug: 'vestido', title: 'Vestido Midi', categoryId: vestidos,
      variants: [{ size: 'P', priceCents: 10000, stock: 10 }, { size: 'M', priceCents: 12000, stock: 10 }],
    });
    const saia = await insertListedProduct(t.prisma, bruno, { slug: 'saia', title: 'Saia Plissada', categoryId: vestidos, variants: [{ size: 'M', priceCents: 5000, stock: 10 }] });
    const blusa = await insertListedProduct(t.prisma, carla, { slug: 'blusa', title: 'Blusa Linho', categoryId: vestidos, variants: [{ size: 'M', priceCents: 3000, stock: 10 }] });
    const a = await variantIds(t.prisma, vestido);
    Object.assign(v, {
      p: a['P/Preto'], m: a['M/Preto'],
      saia: (await variantIds(t.prisma, saia))['M/Preto'],
      blusa: (await variantIds(t.prisma, blusa))['M/Preto'],
    });
  });

  const reservedOf = async (variantId: string) => (await t.prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).reserved;

  /** Nada nasceu e nada foi reservado: a conferência é antes de qualquer escrita. */
  async function expectNothingHappened() {
    expect(await t.prisma.order.count()).toBe(0);
    expect(await t.prisma.stockReservation.count()).toBe(0);
    expect(await t.prisma.payment.count()).toBe(0);
    expect(await t.prisma.productVariant.aggregate({ _sum: { reserved: true } })).toEqual({ _sum: { reserved: 0 } });
    expect(gateway.created).toHaveLength(0);
  }

  // Dado: a Dani, com um endereço e um carrinho de duas lojas que têm frete (o vestido da Ana, 2 x R$ 100,
  //       e a saia do Bruno, R$ 50, que tem frete grátis a partir de R$ 40 e comissão própria de 15%)
  // Quando: ela inicia o pagamento
  // Então: nasce o pedido PENDING_PAYMENT VT-000001 com um sub-pedido por loja (subtotal, frete e comissão), os itens
  //        congelados (título, variante, foto, preço) e o endereço copiado
  // E: o estoque fica reservado por 15 minutos e a resposta traz número, página de pagamento e o vencimento
  it('AC-159: cria o pedido, os sub-pedidos e as reservas @spec:AC-159 @spec:US-051', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 2 }, { variantId: v.saia!, quantity: 1 }]);
    const antes = Date.now();

    const res = await checkout.start({ auth: dani.auth }, { addressId: daniAddress });

    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const order = await t.prisma.order.findFirstOrThrow({
      include: { sellerOrders: { include: { items: true }, orderBy: { itemsSubtotalCents: 'desc' } }, reservations: true, payment: true },
    });
    expect(res.body).toEqual({
      orderId: order.id,
      number: 'VT-000001',
      checkoutUrl: 'https://sandbox.asaas.com/checkoutSession/show/chk_teste_1',
      expiresAt: order.reservationExpiresAt.toISOString(),
    });
    const minutos = (order.reservationExpiresAt.getTime() - antes) / 60_000;
    expect(minutos).toBeGreaterThan(14.9);
    expect(minutos).toBeLessThan(15.1);

    expect(order).toMatchObject({
      number: 'VT-000001', userId: dani.id, status: 'PENDING_PAYMENT',
      itemsTotalCents: 25000, shippingTotalCents: 1590, discountTotalCents: 0, grandTotalCents: 26590, paidAt: null,
      shippingAddress: {
        recipientName: 'Dani Souza', zipCode: '01310100', street: 'Avenida Paulista', number: '1000',
        complement: 'Apto 12', district: 'Bela Vista', city: 'São Paulo', state: 'SP',
      },
    });
    expect(order.sellerOrders).toHaveLength(2);
    const [daAna, doBruno] = order.sellerOrders;
    expect(daAna).toMatchObject({
      sellerId: ana.sellerId, status: 'AWAITING_PAYMENT', itemsSubtotalCents: 20000, shippingCents: 1590,
      commissionBps: 1200, commissionCents: 2400, payoutAmountCents: 20000 - 2400 + 1590,
    });
    expect(doBruno).toMatchObject({
      sellerId: bruno.sellerId, itemsSubtotalCents: 5000, shippingCents: 0,
      commissionBps: 1500, commissionCents: 750, payoutAmountCents: 5000 - 750,
    });
    expect(daAna!.items).toHaveLength(1);
    expect(daAna!.items[0]).toMatchObject({
      variantId: v.p, productTitle: 'Vestido Midi', variantLabel: 'P / Preto', unitPriceCents: 10000, quantity: 2, totalCents: 20000, refundedQuantity: 0,
    });
    expect(daAna!.items[0]!.imageUrl).toMatch(/^https:\/\/storage\.test\/public\/sellers\/.+\.webp$/);

    expect(order.reservations.map((r) => [r.variantId, r.quantity, r.status, r.expiresAt.getTime()]).sort()).toEqual(
      [[v.p, 2, 'ACTIVE', order.reservationExpiresAt.getTime()], [v.saia, 1, 'ACTIVE', order.reservationExpiresAt.getTime()]].sort(),
    );
    expect(await reservedOf(v.p!)).toBe(2);
    expect(await reservedOf(v.saia!)).toBe(1);
    expect(await reservedOf(v.m!)).toBe(0);
    expect(order.payment).toMatchObject({
      asaasCheckoutId: 'chk_teste_1', checkoutUrl: res.body.checkoutUrl, status: 'PENDING', amountCents: 26590, billingType: null,
    });
  });

  // Dado: um pedido criado
  // Quando: a loja muda o preço, a Dani edita o endereço e o admin muda a comissão
  // Então: o pedido continua com o preço, o endereço e a comissão da hora da compra (RN-5, RN-7, ASM-052)
  it('AC-159: preço, endereço e comissão ficam congelados no pedido @spec:AC-159', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.saia!, quantity: 2 }]);
    expect((await checkout.start({ auth: dani.auth }, { addressId: daniAddress })).status).toBe(201);

    await t.prisma.productVariant.update({ where: { id: v.saia! }, data: { priceCents: 9900 } });
    await t.prisma.address.update({ where: { id: daniAddress }, data: { street: 'Rua Nova', recipientName: 'Outra Pessoa' } });
    await t.prisma.seller.update({ where: { id: bruno.sellerId }, data: { commissionBps: 3000 } });

    const order = await t.prisma.order.findFirstOrThrow({ include: { sellerOrders: { include: { items: true } } } });
    expect(order.shippingAddress).toMatchObject({ street: 'Avenida Paulista', recipientName: 'Dani Souza' });
    expect(order.sellerOrders[0]).toMatchObject({ commissionBps: 1500, commissionCents: 1500, itemsSubtotalCents: 10000 });
    expect(order.sellerOrders[0]!.items[0]).toMatchObject({ unitPriceCents: 5000, totalCents: 10000 });

    await t.prisma.address.update({ where: { id: daniAddress }, data: { street: 'Avenida Paulista', recipientName: 'Dani Souza' } });
    await t.prisma.seller.update({ where: { id: bruno.sellerId }, data: { commissionBps: 1500 } });
  });

  // Dado: dois compradores
  // Quando: cada um inicia o pagamento, um depois do outro
  // Então: os números seguem a sequência (VT-000001, VT-000002) e o carrinho continua cheio (ASM-055)
  it('AC-159: números em sequência e carrinho intacto @spec:AC-159', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.m!, quantity: 1 }]);
    await fillCart(t.prisma, eva.id, [{ variantId: v.m!, quantity: 1 }]);
    const primeiro = await checkout.start({ auth: dani.auth }, { addressId: daniAddress });
    const segundo = await checkout.start({ auth: eva.auth }, { addressId: evaAddress });
    expect([primeiro.body.number, segundo.body.number]).toEqual(['VT-000001', 'VT-000002']);
    expect(await reservedOf(v.m!)).toBe(2);
    expect(await t.prisma.cartItem.count()).toBe(2);
  });

  // Dado: um carrinho vazio (sem carrinho e com carrinho sem itens) e o da Eva cheio
  // Quando: a Dani inicia o pagamento
  // Então: 422 CART_EMPTY, sem usar o carrinho de outra pessoa
  it('AC-160: carrinho vazio é 422 CART_EMPTY @spec:AC-160', async () => {
    await fillCart(t.prisma, eva.id, [{ variantId: v.m!, quantity: 1 }]);
    const semCarrinho = await checkout.start({ auth: dani.auth }, { addressId: daniAddress });
    expect([semCarrinho.status, semCarrinho.body.code]).toEqual([422, 'CART_EMPTY']);

    await t.prisma.cart.create({ data: { userId: dani.id } });
    const vazio = await checkout.start({ auth: dani.auth }, { addressId: daniAddress });
    expect([vazio.status, vazio.body.code]).toEqual([422, 'CART_EMPTY']);
    await expectNothingHappened();
  });

  // Dado: o preço do vestido mudou depois da última vez que a Dani viu o carrinho
  // Quando: ela inicia o pagamento
  // Então: 409 PRICE_CHANGED com o item, o preço que ela viu e o novo; nada nasce nem é reservado
  // E: o carrinho não é alterado pelo checkout: a próxima leitura dele mostra o aviso (ASM-050)
  it('AC-160: preço mudado é 409 PRICE_CHANGED e o carrinho mostra o aviso depois @spec:AC-160', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }, { variantId: v.saia!, quantity: 1 }]);
    await t.prisma.productVariant.update({ where: { id: v.p! }, data: { priceCents: 11000 } });

    const res = await checkout.start({ auth: dani.auth }, { addressId: daniAddress });

    expect([res.status, res.body.code]).toEqual([409, 'PRICE_CHANGED']);
    expect(res.body.items).toEqual([{ variantId: v.p, title: 'Vestido Midi', fromCents: 10000, toCents: 11000 }]);
    await expectNothingHappened();
    const lido = await cartApi(t).get({ auth: dani.auth });
    expect(lido.body.groups[0].items[0].priceChanged).toEqual({ fromCents: 10000, toCents: 11000 });
  });

  // Dado: a Dani quer 3 e só há 2 livres; e outra variante esgotada
  // Quando: ela inicia o pagamento
  // Então: 409 OUT_OF_STOCK com o pedido e o disponível de cada item; nada é reservado
  it('AC-160: mais do que há livre é 409 OUT_OF_STOCK, com o disponível @spec:AC-160', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 3 }, { variantId: v.saia!, quantity: 1 }]);
    await t.prisma.productVariant.update({ where: { id: v.p! }, data: { reserved: 8 } });

    const res = await checkout.start({ auth: dani.auth }, { addressId: daniAddress });
    expect([res.status, res.body.code]).toEqual([409, 'OUT_OF_STOCK']);
    expect(res.body.items).toEqual([{ variantId: v.p, title: 'Vestido Midi', requested: 3, available: 2 }]);
    expect(await reservedOf(v.p!)).toBe(8);
    expect(await reservedOf(v.saia!)).toBe(0);
    expect(await t.prisma.order.count()).toBe(0);

    await t.prisma.productVariant.update({ where: { id: v.p! }, data: { reserved: 10 } });
    const esgotado = await checkout.start({ auth: dani.auth }, { addressId: daniAddress });
    expect(esgotado.body.items).toEqual([{ variantId: v.p, title: 'Vestido Midi', requested: 3, available: 0 }]);
  });

  // Dado: o produto saiu de venda (arquivado), a variante saiu da grade ou a loja foi suspensa
  // Quando: a Dani inicia o pagamento
  // Então: 409 ITEM_UNAVAILABLE com o item, sem reservar nada
  it('AC-160: item que saiu de venda é 409 ITEM_UNAVAILABLE @spec:AC-160', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }, { variantId: v.saia!, quantity: 1 }]);
    const casos: [string, () => Promise<unknown>, () => Promise<unknown>][] = [
      [
        'produto arquivado',
        () => t.prisma.product.updateMany({ where: { slug: 'saia' }, data: { status: 'ARCHIVED' } }),
        () => t.prisma.product.updateMany({ where: { slug: 'saia' }, data: { status: 'ACTIVE' } }),
      ],
      [
        'variante fora da grade',
        () => t.prisma.productVariant.update({ where: { id: v.saia! }, data: { archivedAt: new Date() } }),
        () => t.prisma.productVariant.update({ where: { id: v.saia! }, data: { archivedAt: null } }),
      ],
      [
        'loja suspensa',
        () => t.prisma.seller.update({ where: { id: bruno.sellerId }, data: { status: 'SUSPENDED' } }),
        () => t.prisma.seller.update({ where: { id: bruno.sellerId }, data: { status: 'APPROVED' } }),
      ],
    ];
    for (const [nome, quebrar, consertar] of casos) {
      await quebrar();
      const res = await checkout.start({ auth: dani.auth }, { addressId: daniAddress });
      expect([nome, res.status, res.body.code]).toEqual([nome, 409, 'ITEM_UNAVAILABLE']);
      expect(res.body.items).toEqual([{ variantId: v.saia, title: 'Saia Plissada' }]);
      await expectNothingHappened();
      await consertar();
    }
  });

  // Dado: um carrinho com a Ana (tem frete) e a Carla (não configurou o frete)
  // Quando: a Dani inicia o pagamento
  // Então: 422 SHIPPING_UNAVAILABLE com a loja da Carla; nem a parte da Ana é reservada
  it('AC-160: loja sem frete é 422 SHIPPING_UNAVAILABLE, com a loja @spec:AC-160', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }, { variantId: v.blusa!, quantity: 1 }]);
    const res = await checkout.start({ auth: dani.auth }, { addressId: daniAddress });
    expect([res.status, res.body.code]).toEqual([422, 'SHIPPING_UNAVAILABLE']);
    expect(res.body.stores).toEqual([{ id: carla.sellerId, slug: 'loja-carla', name: 'Loja Carla' }]);
    expect(res.body.detail).toContain('Loja Carla');
    await expectNothingHappened();
  });

  // Dado: um endereço com CEP fora de qualquer faixa (não dá para calcular o frete)
  // Quando: a Dani inicia o pagamento
  // Então: 422 SHIPPING_UNAVAILABLE para as lojas do carrinho
  it('AC-160: CEP sem região não tem frete @spec:AC-160', async () => {
    const semRegiao = await createAddress(t.prisma, dani.id, { zipCode: '00000000', isDefault: false });
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    const res = await checkout.start({ auth: dani.auth }, { addressId: semRegiao });
    expect([res.status, res.body.code]).toEqual([422, 'SHIPPING_UNAVAILABLE']);
    await expectNothingHappened();
    await t.prisma.address.delete({ where: { id: semRegiao } });
  });

  // Dado: o endereço da Eva, um que não existe e um valor que nem é um id
  // Quando: a Dani inicia o pagamento com cada um
  // Então: 404 ADDRESS_NOT_FOUND para o de outra pessoa e o inexistente (iguais para quem pergunta); 400 para o malformado
  it('AC-160: endereço de outra pessoa é 404 ADDRESS_NOT_FOUND @spec:AC-160', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    for (const addressId of [evaAddress, '0199ffff-ffff-7fff-8fff-ffffffffffff']) {
      const res = await checkout.start({ auth: dani.auth }, { addressId });
      expect([res.status, res.body.code], addressId).toEqual([404, 'ADDRESS_NOT_FOUND']);
    }
    await expectNothingHappened();
    for (const body of [{}, { addressId: 'abc' }, { addressId: daniAddress, extra: 1 }, { addressId: null }]) {
      const res = await checkout.start({ auth: dani.auth }, body);
      expect([res.status, res.body.code], JSON.stringify(body)).toEqual([400, 'VALIDATION_FAILED']);
    }
    await expectNothingHappened();
  });

  // Dado: uma variante com 1 unidade livre no carrinho de duas pessoas
  // Quando: as duas iniciam o pagamento ao mesmo tempo (duas requisições de verdade, em paralelo)
  // Então: exatamente uma recebe 201 e a outra 409 OUT_OF_STOCK
  // E: a variante termina com 1 reservada, nunca 2
  it('AC-161: a última unidade vai para uma só das duas compras ao mesmo tempo @spec:AC-161', async () => {
    await t.prisma.productVariant.update({ where: { id: v.saia! }, data: { stock: 1 } });
    await fillCart(t.prisma, dani.id, [{ variantId: v.saia!, quantity: 1 }]);
    await fillCart(t.prisma, eva.id, [{ variantId: v.saia!, quantity: 1 }]);

    const [daDani, daEva] = await Promise.all([
      checkout.start({ auth: dani.auth }, { addressId: daniAddress }),
      checkout.start({ auth: eva.auth }, { addressId: evaAddress }),
    ]);

    expect([daDani.status, daEva.status].sort()).toEqual([201, 409]);
    const perdeu = daDani.status === 409 ? daDani : daEva;
    expect(perdeu.body.code).toBe('OUT_OF_STOCK');
    expect(await reservedOf(v.saia!)).toBe(1);
    expect(await t.prisma.order.count()).toBe(1);
    expect(await t.prisma.stockReservation.count()).toBe(1);
    expect(gateway.created).toHaveLength(1);
  });

  // Dado: 3 unidades livres e 8 compradores querendo 1 cada
  // Quando: todos iniciam o pagamento ao mesmo tempo
  // Então: exatamente 3 recebem 201 e 5 recebem 409; reservado = 3, nunca mais
  // E: quem perdeu não gastou número: os pedidos são VT-000001 a VT-000003
  it('AC-161: muitos compradores, estoque 3: vendem 3 e só 3 @spec:AC-161', async () => {
    await t.prisma.productVariant.update({ where: { id: v.saia! }, data: { stock: 3 } });
    const compradores: { person: TestPerson; address: string }[] = [];
    for (let i = 0; i < 8; i++) {
      const person = await createPerson(t.prisma, `Cliente${i}`);
      compradores.push({ person, address: await createAddress(t.prisma, person.id) });
      await fillCart(t.prisma, person.id, [{ variantId: v.saia!, quantity: 1 }]);
    }

    const respostas = await Promise.all(compradores.map(({ person, address }) => checkout.start({ auth: person.auth }, { addressId: address })));

    expect(respostas.filter((r) => r.status === 201)).toHaveLength(3);
    expect(respostas.filter((r) => r.status === 409 && r.body.code === 'OUT_OF_STOCK')).toHaveLength(5);
    expect(await reservedOf(v.saia!)).toBe(3);
    expect(await t.prisma.order.count()).toBe(3);
    expect((await t.prisma.order.findMany({ select: { number: true }, orderBy: { number: 'asc' } })).map((o) => o.number)).toEqual([
      'VT-000001', 'VT-000002', 'VT-000003',
    ]);
  });

  /** Um pedido já montado, para gravar direto no repositório (sem passar pelas conferências do caso de uso). */
  function draftOf(...compras: [sellerId: string, variantId: string, quantity: number, unitPriceCents: number][]): OrderDraft {
    const sellerOrders = compras.map(([sellerId, variantId, quantity, unitPriceCents]) => {
      const itemsSubtotalCents = unitPriceCents * quantity;
      const commissionCents = Math.floor((itemsSubtotalCents * 1200 + 5000) / 10000);
      const item = { variantId, productTitle: 'Peça', variantLabel: 'M / Preto', imageUrl: null, unitPriceCents, quantity, totalCents: itemsSubtotalCents };
      return { sellerId, storeName: 'Loja', items: [item], itemsSubtotalCents, shippingCents: 0, commissionBps: 1200, commissionCents, payoutAmountCents: itemsSubtotalCents - commissionCents };
    });
    const total = sellerOrders.reduce((sum, so) => sum + so.itemsSubtotalCents, 0);
    const address = { recipientName: 'Dani', zipCode: '01310100', street: 'Rua', number: '1', complement: null, district: 'Centro', city: 'São Paulo', state: 'SP' } as const;
    return {
      userId: dani.id,
      address,
      fingerprint: fingerprintOf(sellerOrders.flatMap((so) => so.items), address),
      sellerOrders,
      itemsTotalCents: total,
      shippingTotalCents: 0,
      grandTotalCents: total,
      expiresAt: new Date(Date.now() + 900_000),
    };
  }

  // Dado: um pedido de duas variantes em que a segunda não cabe mais na hora de reservar
  // Quando: o repositório grava o pedido
  // Então: lança OUT_OF_STOCK e a primeira reserva também é desfeita: nenhuma linha fica (uma transação só)
  // E: o número do pedido não é gasto
  it('AC-161: se uma reserva falha, todas se desfazem @spec:AC-161 @spec:AC-160', async () => {
    const orders = t.app.get<OrderRepository>(ORDER_REPOSITORY);

    const falha = await orders.place(draftOf([ana.sellerId, v.p!, 2, 10000], [bruno.sellerId, v.saia!, 11, 5000])).catch((error: unknown) => error);

    expect(falha).toBeInstanceOf(InsufficientStockError);
    expect((falha as InsufficientStockError).extensions).toEqual({
      items: [{ variantId: v.saia, title: 'Peça', requested: 11, available: 10 }],
    });
    await expectNothingHappened();

    // Quem não conseguiu reservar não gasta número: o próximo pedido é o VT-000001.
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    const seguinte = await checkout.start({ auth: dani.auth }, { addressId: daniAddress });
    expect(seguinte.body.number).toBe('VT-000001');
  });

  // Dado: a variante saiu da grade entre a conferência e a reserva (a loja arquivou na hora)
  // Quando: o repositório tenta reservar
  // Então: lança ITEM_UNAVAILABLE (e não "sem estoque"), e nada é reservado
  it('AC-160: variante arquivada na hora da reserva é ITEM_UNAVAILABLE @spec:AC-160', async () => {
    const orders = t.app.get<OrderRepository>(ORDER_REPOSITORY);
    await t.prisma.productVariant.update({ where: { id: v.saia! }, data: { archivedAt: new Date() } });

    await expect(orders.place(draftOf([ana.sellerId, v.p!, 1, 10000], [bruno.sellerId, v.saia!, 1, 5000]))).rejects.toBeInstanceOf(ItemUnavailableError);

    await expectNothingHappened();
  });

  /**
   * O caso de uso com um leitor que, logo depois de ler o carrinho (a conferência já passou), muda o
   * banco: é a janela entre a leitura e a reserva, onde só a transação enxerga o que mudou.
   */
  function startComMudancaNaJanela(mudar: () => Promise<unknown>): StartCheckoutUseCase {
    const real = t.app.get<CheckoutReader>(CHECKOUT_READER);
    const leitor: CheckoutReader = {
      cartLines: async (userId) => {
        const linhas = await real.cartLines(userId);
        await mudar();
        return linhas;
      },
      address: (userId, addressId) => real.address(userId, addressId),
      sellerIdOf: (userId) => real.sellerIdOf(userId),
      shippingOf: (ids) => real.shippingOf(ids),
      commissionBpsOf: (ids) => real.commissionBpsOf(ids),
    };
    return new StartCheckoutUseCase(leitor, t.app.get<OrderRepository>(ORDER_REPOSITORY), t.app.get<IdempotencyStore>(IDEMPOTENCY_STORE), gateway.asGateway(), storage, 'http://localhost:3000', t.app.get<JobQueue>(JOB_QUEUE));
  }

  // Dado: a conferência passou e, antes de reservar, a loja muda o preço do vestido
  // Quando: o pedido é gravado
  // Então: 409 PRICE_CHANGED (o preço congelado e o de agora) e nada é reservado nem criado: quem vale é o banco, na transação
  it('AC-160: preço que muda entre a leitura e a reserva é PRICE_CHANGED @spec:AC-160', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }, { variantId: v.saia!, quantity: 1 }]);
    const caso = startComMudancaNaJanela(() => t.prisma.productVariant.update({ where: { id: v.saia! }, data: { priceCents: 5500 } }));

    const falha = await caso.execute({ userId: dani.id, addressId: daniAddress, key: randomUUID() }).catch((error: unknown) => error);

    expect(falha).toBeInstanceOf(PriceChangedError);
    expect((falha as PriceChangedError).extensions).toEqual({
      items: [{ variantId: v.saia, title: 'Saia Plissada', fromCents: 5000, toCents: 5500 }],
    });
    await expectNothingHappened();
  });

  // Dado: a conferência passou e, antes de reservar, o produto sai de venda (arquivado) ou a loja é suspensa
  // Quando: o pedido é gravado
  // Então: 409 ITEM_UNAVAILABLE, sem reservar nada (nem a parte da outra loja)
  it('AC-160: item que sai de venda entre a leitura e a reserva é ITEM_UNAVAILABLE @spec:AC-160', async () => {
    const casos: [string, () => Promise<unknown>, () => Promise<unknown>][] = [
      [
        'produto arquivado',
        () => t.prisma.product.updateMany({ where: { slug: 'saia' }, data: { status: 'ARCHIVED' } }),
        () => t.prisma.product.updateMany({ where: { slug: 'saia' }, data: { status: 'ACTIVE' } }),
      ],
      [
        'produto suspenso',
        () => t.prisma.product.updateMany({ where: { slug: 'saia' }, data: { status: 'SUSPENDED' } }),
        () => t.prisma.product.updateMany({ where: { slug: 'saia' }, data: { status: 'ACTIVE' } }),
      ],
      [
        'loja suspensa',
        () => t.prisma.seller.update({ where: { id: bruno.sellerId }, data: { status: 'SUSPENDED' } }),
        () => t.prisma.seller.update({ where: { id: bruno.sellerId }, data: { status: 'APPROVED' } }),
      ],
    ];
    for (const [nome, quebrar, consertar] of casos) {
      await t.prisma.cartItem.deleteMany();
      await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }, { variantId: v.saia!, quantity: 1 }]);
      const falha = await startComMudancaNaJanela(quebrar).execute({ userId: dani.id, addressId: daniAddress, key: randomUUID() }).catch((error: unknown) => error);
      expect([nome, (falha as Error).name], nome).toEqual([nome, 'ItemUnavailableError']);
      expect((falha as ItemUnavailableError).extensions).toEqual({ items: [{ variantId: v.saia, title: 'Saia Plissada' }] });
      await expectNothingHappened();
      await consertar();
    }
  });

  // Dado: a conferência passou e, antes de reservar, o estoque acaba
  // Quando: o pedido é gravado
  // Então: 409 OUT_OF_STOCK (e não preço nem fora de venda), com o disponível
  it('AC-161: estoque que acaba entre a leitura e a reserva é OUT_OF_STOCK @spec:AC-161', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.saia!, quantity: 2 }]);
    const caso = startComMudancaNaJanela(() => t.prisma.productVariant.update({ where: { id: v.saia! }, data: { stock: 1 } }));

    const falha = await caso.execute({ userId: dani.id, addressId: daniAddress, key: randomUUID() }).catch((error: unknown) => error);

    expect(falha).toBeInstanceOf(InsufficientStockError);
    expect((falha as InsufficientStockError).extensions).toEqual({
      items: [{ variantId: v.saia, title: 'Saia Plissada', requested: 2, available: 1 }],
    });
    await expectNothingHappened();
  });

  // Dado: a API sem SITE_URL em produção (o Asaas não saberia para onde devolver quem pagou)
  // Quando: a Dani inicia o pagamento
  // Então: recusa antes de reservar qualquer coisa
  it('AC-159: sem o endereço do site, não reserva nada @spec:AC-159', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    const semSite = new StartCheckoutUseCase(
      t.app.get<CheckoutReader>(CHECKOUT_READER),
      t.app.get<OrderRepository>(ORDER_REPOSITORY),
      t.app.get<IdempotencyStore>(IDEMPOTENCY_STORE),
      gateway.asGateway(),
      storage,
      null,
      t.app.get<JobQueue>(JOB_QUEUE),
    );

    await expect(semSite.execute({ userId: dani.id, addressId: daniAddress, key: randomUUID() })).rejects.toThrow(/SITE_URL/);

    await expectNothingHappened();
  });

  // Dado: quem não está logado
  // Quando: inicia o pagamento
  // Então: 401
  it('AC-165: sem login é 401 @spec:AC-165', async () => {
    const res = await checkout.start({}, { addressId: daniAddress });
    expect(res.status).toBe(401);
    const invalido = await checkout.start({ auth: 'Bearer lixo' }, { addressId: daniAddress });
    expect(invalido.status).toBe(401);
    await expectNothingHappened();
  });

  // Dado: a Ana, vendedora, com um item da própria loja no carrinho (RN-16)
  // Quando: ela inicia o pagamento
  // Então: 422 OWN_PRODUCT, sem reservar nada; com itens só de outras lojas, ela compra normalmente
  it('AC-165: vendedor não compra o próprio produto @spec:AC-165', async () => {
    const anaAddress = await createAddress(t.prisma, ana.id);
    await fillCart(t.prisma, ana.id, [{ variantId: v.p!, quantity: 1 }, { variantId: v.saia!, quantity: 1 }]);
    const res = await checkout.start({ auth: ana.auth }, { addressId: anaAddress });
    expect([res.status, res.body.code]).toEqual([422, 'OWN_PRODUCT']);
    await expectNothingHappened();

    await t.prisma.cartItem.deleteMany({ where: { variantId: v.p! } });
    const outra = await checkout.start({ auth: ana.auth }, { addressId: anaAddress });
    expect(outra.status, JSON.stringify(outra.body)).toBe(201);
  });

  // Dado: um carrinho de duas lojas, com R$ 15,90 de frete
  // Quando: a Dani inicia o pagamento
  // Então: o Checkout do Asaas é criado depois de o pedido estar gravado, com a referência do pedido, a validade
  //        da reserva (15 minutos), os itens e o frete somando o total do pedido, e os retornos para o site
  // E: o pagamento do pedido guarda o id e a página do Checkout (Pix e cartão: o adaptador, AC-037)
  it('AC-165: o Checkout do Asaas leva a referência, a validade e o total do pedido @spec:AC-165', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 2 }, { variantId: v.saia!, quantity: 1 }]);
    let vistoNaChamada: { status: string; reservas: number; pagamentos: number } | null = null;
    gateway.onCreate = async (input) => {
      const order = await t.prisma.order.findUnique({ where: { id: input.reference }, include: { reservations: true, payment: true } });
      vistoNaChamada = { status: order?.status ?? 'AUSENTE', reservas: order?.reservations.length ?? 0, pagamentos: order?.payment ? 1 : 0 };
    };

    const res = await checkout.start({ auth: dani.auth }, { addressId: daniAddress });

    expect(res.status).toBe(201);
    // Depois do commit: o pedido e as reservas já existiam quando o Asaas foi chamado; o pagamento ainda não.
    expect(vistoNaChamada).toEqual({ status: 'PENDING_PAYMENT', reservas: 2, pagamentos: 0 });
    expect(gateway.created).toHaveLength(1);
    const pedido = gateway.created[0]!;
    expect(pedido.reference).toBe(res.body.orderId);
    expect(pedido.expiresInMinutes).toBe(15);
    expect(pedido.items).toEqual([
      { name: 'Vestido Midi (P / Preto)', quantity: 2, unitAmountCents: 10000 },
      { name: 'Saia Plissada (M / Preto)', quantity: 1, unitAmountCents: 5000 },
      { name: 'Frete', quantity: 1, unitAmountCents: 1590 },
    ]);
    const total = pedido.items.reduce((sum, i) => sum + i.quantity * i.unitAmountCents, 0);
    expect(total).toBe((await t.prisma.order.findUniqueOrThrow({ where: { id: res.body.orderId } })).grandTotalCents);
    expect(pedido.successUrl).toBe(`http://localhost:3000/checkout/confirmacao?pedido=${res.body.orderId}`);
    expect(pedido.expiredUrl).toBe(pedido.successUrl);
    expect(pedido.cancelUrl).toBe('http://localhost:3000/checkout');
    const pagamento = await t.prisma.payment.findUniqueOrThrow({ where: { orderId: res.body.orderId } });
    expect(pagamento).toMatchObject({ asaasCheckoutId: 'chk_teste_1', checkoutUrl: res.body.checkoutUrl, amountCents: total });
  });
});
