import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { CancelCheckoutJob, CancelCheckoutUseCase, CANCEL_CHECKOUT_QUEUE } from '../src/modules/checkout/application/cancel-checkout.use-case.js';
import { ExpireOrdersJob, ExpireOrdersUseCase, EXPIRE_ORDERS_QUEUE } from '../src/modules/checkout/application/expire-orders.use-case.js';
import { ORDER_REPOSITORY, type OrderRepository } from '../src/modules/checkout/application/order.repository.js';
import { InsufficientStockError } from '../src/modules/checkout/domain/checkout-errors.js';
import { fingerprintOf, type OrderDraft } from '../src/modules/checkout/domain/order.js';
import { JOB_QUEUE, type JobQueue } from '../src/shared/queue/job-queue.port.js';
import { OutboxRelay } from '../src/shared/outbox/outbox-relay.js';
import { createPerson, startTestApp, type TestApp, type TestPerson } from './support/admin-test-kit.js';
import { variantIds } from './support/cart-test-kit.js';
import {
  checkoutApi,
  createAddress,
  FakeCheckoutGateway,
  fillCart,
  RecordingQueue,
  setShipping,
  wipeOrders,
} from './support/checkout-test-kit.js';
import { createCategory, createStore, insertListedProduct, type TestStore } from './support/product-test-kit.js';
import { FakeStorage } from './support/storage-test-kit.js';

const esperar = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(condition: () => boolean, timeoutMs = 15_000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('tempo esgotado esperando a fila');
    await esperar(100);
  }
}

describe('US-053 — A reserva vencida devolve o estoque', () => {
  let t: TestApp;
  const gateway = new FakeCheckoutGateway();
  let checkout: ReturnType<typeof checkoutApi>;
  let orders: OrderRepository;
  let ana: TestStore;
  let vestidos: string;
  let dani: TestPerson;
  let eva: TestPerson;
  let daniAddress: string;
  let daniOutroEndereco: string;
  let evaAddress: string;
  const v: Record<string, string> = {};

  beforeAll(async () => {
    t = await startTestApp([], { paymentGateway: gateway.asGateway(), storageGateway: new FakeStorage(), env: { RUN_WORKER: 'false' } });
    await new Promise<void>((resolve) => (t.app.getHttpServer() as Server).listen(0, resolve));
    checkout = checkoutApi(t);
    orders = t.app.get<OrderRepository>(ORDER_REPOSITORY);
    vestidos = await createCategory(t.prisma, 'vestidos');
    ana = await createStore(t, 'Ana', vestidos);
    await setShipping(t.prisma, ana.sellerId, { rateCents: 1590 });
    dani = await createPerson(t.prisma, 'Dani');
    eva = await createPerson(t.prisma, 'Eva');
    daniAddress = await createAddress(t.prisma, dani.id);
    daniOutroEndereco = await createAddress(t.prisma, dani.id, { isDefault: false, city: 'Santos' });
    evaAddress = await createAddress(t.prisma, eva.id);
  });

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    gateway.reset();
    await t.prisma.outboxEvent.deleteMany();
    await t.prisma.$executeRaw`DELETE FROM pgboss.job WHERE name = ${CANCEL_CHECKOUT_QUEUE}`;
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
  const statusOf = async (orderId: string) => (await t.prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status;
  const reservationsOf = async (orderId: string) => (await t.prisma.stockReservation.findMany({ where: { orderId } })).map((r) => r.status);
  const vencer = (orderId: string, minutos = 1) =>
    t.prisma.$executeRaw`UPDATE orders SET reservation_expires_at = now() - (${minutos}::int * interval '1 minute') WHERE id = ${orderId}::uuid`;

  /** Um pedido de verdade, pela API: pendente, com reserva e página de pagamento. */
  async function pedido(person: TestPerson, address: string, items: [string, number][]): Promise<{ orderId: string; checkoutUrl: string }> {
    await t.prisma.cartItem.deleteMany({ where: { cart: { userId: person.id } } });
    await fillCart(t.prisma, person.id, items.map(([variantId, quantity]) => ({ variantId, quantity })));
    const res = await checkout.start({ auth: person.auth }, { addressId: address });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body;
  }

  /** Os jobs de cancelamento de Checkout que foram para a fila de verdade (o worker está desligado: eles ficam lá). */
  const cancelJobs = async () =>
    (await t.prisma.$queryRaw<{ data: { orderId: string; checkoutId: string } }[]>`SELECT data FROM pgboss.job WHERE name = ${CANCEL_CHECKOUT_QUEUE}`).map((j) => j.data);
  const checkoutIdOf = async (orderId: string) => (await t.prisma.payment.findUniqueOrThrow({ where: { orderId } })).asaasCheckoutId;
  /** Um pedido de um item só, já montado, para gravar direto no repositório. */
  function draftOf(userId: string, sellerId: string, variantId: string, unitPriceCents: number): OrderDraft {
    const address = { recipientName: 'Dani', zipCode: '01310100', street: 'Rua', number: '1', complement: null, district: 'Centro', city: 'São Paulo', state: 'SP' } as const;
    const item = { variantId, productTitle: 'Peça', variantLabel: 'M / Preto', imageUrl: null, unitPriceCents, quantity: 1, totalCents: unitPriceCents };
    const commission = Math.floor((unitPriceCents * 1200 + 5000) / 10000);
    return {
      userId,
      address,
      fingerprint: fingerprintOf([item], address),
      sellerOrders: [{ sellerId, storeName: 'Loja', items: [item], itemsSubtotalCents: unitPriceCents, shippingCents: 0, commissionBps: 1200, commissionCents: commission, payoutAmountCents: unitPriceCents - commission }],
      itemsTotalCents: unitPriceCents,
      shippingTotalCents: 0,
      grandTotalCents: unitPriceCents,
      expiresAt: new Date(Date.now() + 900_000),
    };
  }
  const comFilaFalsa = () => {
    const queue = new RecordingQueue();
    const acordou = { vezes: 0 };
    const relay = { wake: () => void acordou.vezes++ } as unknown as OutboxRelay;
    return { queue, acordou, expiracao: new ExpireOrdersUseCase(orders, queue, relay) };
  };
  const eventos = () =>
    t.prisma.outboxEvent.findMany({ where: { type: 'OrderExpired' }, select: { aggregateType: true, aggregateId: true, payload: true } });

  // Dado: um pedido PENDING_PAYMENT cuja reserva venceu há 1 minuto, e outro ainda dentro do prazo
  // Quando: o job de expiração roda
  // Então: o primeiro fica EXPIRED, as reservas dele são liberadas (o reservado da variante volta) e o Checkout dele vai para o cancelamento
  // E: o segundo não muda
  it('AC-167: expira o pedido vencido, solta o estoque e manda cancelar o Checkout @spec:AC-167 @spec:US-053', async () => {
    const vencido = await pedido(dani, daniAddress, [[v.p!, 2], [v.m!, 1]]);
    const vigente = await pedido(eva, evaAddress, [[v.p!, 1]]);
    await vencer(vencido.orderId);
    const { queue, acordou, expiracao } = comFilaFalsa();

    expect(await expiracao.execute()).toBe(1);

    expect(await eventos()).toEqual([{ aggregateType: 'Order', aggregateId: vencido.orderId, payload: { orderId: vencido.orderId } }]);
    expect(acordou.vezes).toBe(1);
    expect(await statusOf(vencido.orderId)).toBe('EXPIRED');
    expect(await reservationsOf(vencido.orderId)).toEqual(['RELEASED', 'RELEASED']);
    expect(await reservedOf(v.p!)).toBe(1);
    expect(await reservedOf(v.m!)).toBe(0);
    expect(await statusOf(vigente.orderId)).toBe('PENDING_PAYMENT');
    expect(await reservationsOf(vigente.orderId)).toEqual(['ACTIVE']);
    // Nem chamando direto: pedido dentro do prazo não expira.
    expect(await orders.expire(vigente.orderId)).toBeNull();
    expect(await statusOf(vigente.orderId)).toBe('PENDING_PAYMENT');
    expect(queue.sent).toEqual([
      { queue: CANCEL_CHECKOUT_QUEUE, data: { orderId: vencido.orderId, checkoutId: await checkoutIdOf(vencido.orderId) } },
    ]);
  });

  // Dado: o pedido já expirado
  // Quando: a expiração roda de novo
  // Então: ele não é expirado outra vez: nada muda e o reservado não é devolvido duas vezes (AC-168)
  it('AC-168: o pedido já expirado não é expirado de novo @spec:AC-168', async () => {
    const outro = await pedido(eva, evaAddress, [[v.p!, 3]]);
    const vencido = await pedido(dani, daniAddress, [[v.p!, 2]]);
    await vencer(vencido.orderId);
    const { queue, expiracao } = comFilaFalsa();
    expect(await expiracao.execute()).toBe(1);

    expect(await expiracao.execute()).toBe(0);
    expect(await orders.expire(vencido.orderId)).toBeNull();

    expect(await eventos()).toHaveLength(1);
    expect(await reservedOf(v.p!)).toBe(3);
    expect(await statusOf(outro.orderId)).toBe('PENDING_PAYMENT');
    expect(queue.sent).toHaveLength(1);
  });

  // Dado: um pedido que já foi marcado como pago, com a reserva vencida
  // Quando: a expiração roda para ele
  // Então: nada muda: continua pago e as reservas continuam
  it('AC-168: o pedido pago não é expirado @spec:AC-168', async () => {
    const pago = await pedido(dani, daniAddress, [[v.p!, 2]]);
    await t.prisma.order.update({ where: { id: pago.orderId }, data: { status: 'PAID', paidAt: new Date() } });
    await vencer(pago.orderId, 5);
    const { queue, acordou, expiracao } = comFilaFalsa();

    expect(await expiracao.execute()).toBe(0);
    expect(acordou.vezes).toBe(0);
    // E mesmo que ele estivesse na lista da rodada e fosse pago só depois (a corrida): o UPDATE condicional não o toca.
    expect(await orders.expire(pago.orderId)).toBeNull();

    expect(await statusOf(pago.orderId)).toBe('PAID');
    expect(await reservationsOf(pago.orderId)).toEqual(['ACTIVE']);
    expect(await reservedOf(v.p!)).toBe(2);
    expect(await eventos()).toEqual([]);
    expect(queue.sent).toEqual([]);
  });

  // Dado: um pedido vencido que a expiração e o pagamento disputam ao mesmo tempo, muitas vezes
  // Então: só um dos dois vence, e o resultado nunca é misturado: pago com as reservas de pé, ou expirado com tudo solto
  it('AC-168: pagamento e expiração ao mesmo tempo nunca deixam o pedido pela metade @spec:AC-168', async () => {
    let pagos = 0;
    let expirados = 0;
    for (let i = 0; i < 20; i++) {
      await wipeOrders(t.prisma);
      await t.prisma.outboxEvent.deleteMany();
      await t.prisma.productVariant.updateMany({ data: { reserved: 0 } });
      const alvo = await pedido(dani, daniAddress, [[v.p!, 1 + (i % 3)]]);
      await vencer(alvo.orderId);

      const [expirou] = await Promise.all([
        orders.expire(alvo.orderId),
        t.prisma.order.updateMany({ where: { id: alvo.orderId, status: 'PENDING_PAYMENT' }, data: { status: 'PAID', paidAt: new Date() } }),
      ]);

      const status = await statusOf(alvo.orderId);
      if (status === 'PAID') {
        pagos++;
        expect(expirou).toBeNull();
        expect(await reservationsOf(alvo.orderId)).toEqual(['ACTIVE']);
        expect(await reservedOf(v.p!)).toBe(1 + (i % 3));
        expect(await eventos()).toEqual([]);
      } else {
        expirados++;
        expect(status).toBe('EXPIRED');
        expect(expirou).not.toBeNull();
        expect(await reservationsOf(alvo.orderId)).toEqual(['RELEASED']);
        expect(await reservedOf(v.p!)).toBe(0);
        expect(await eventos()).toHaveLength(1);
      }
    }
    expect(pagos + expirados).toBe(20);
  });

  // Dado: duas rodadas de expiração ao mesmo tempo para o mesmo pedido vencido
  // Então: uma só o expira (e solta o estoque uma vez)
  it('AC-168: duas expirações ao mesmo tempo soltam o estoque uma vez só @spec:AC-168', async () => {
    const outro = await pedido(eva, evaAddress, [[v.p!, 3]]);
    const vencido = await pedido(dani, daniAddress, [[v.p!, 2]]);
    await vencer(vencido.orderId);

    const resultados = await Promise.all([orders.expire(vencido.orderId), orders.expire(vencido.orderId), orders.expire(vencido.orderId)]);

    expect(resultados.filter((r) => r !== null)).toHaveLength(1);
    expect(await reservedOf(v.p!)).toBe(3);
    expect(await statusOf(outro.orderId)).toBe('PENDING_PAYMENT');
  });

  // Dado: a gravação do fato na outbox falha no meio da expiração
  // Então: a expiração inteira se desfaz (uma transação só): o pedido continua pendente e com as reservas de pé
  it('AC-167: sem o fato na outbox não há expiração, tudo na mesma transação @spec:AC-167', async () => {
    const vencido = await pedido(dani, daniAddress, [[v.p!, 2]]);
    await vencer(vencido.orderId);
    await t.prisma.$executeRawUnsafe(
      `CREATE FUNCTION recusa_evento() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'outbox fora do ar'; END $$ LANGUAGE plpgsql`,
    );
    await t.prisma.$executeRawUnsafe('CREATE TRIGGER recusa_evento BEFORE INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION recusa_evento()');
    try {
      await expect(orders.expire(vencido.orderId)).rejects.toThrow();
    } finally {
      await t.prisma.$executeRawUnsafe('DROP TRIGGER recusa_evento ON outbox_events');
      await t.prisma.$executeRawUnsafe('DROP FUNCTION recusa_evento()');
    }

    expect(await statusOf(vencido.orderId)).toBe('PENDING_PAYMENT');
    expect(await reservationsOf(vencido.orderId)).toEqual(['ACTIVE']);
    expect(await reservedOf(v.p!)).toBe(2);
    expect(await eventos()).toEqual([]);
    // Recuperada a outbox, a rodada seguinte expira normalmente.
    expect(await orders.expire(vencido.orderId)).not.toBeNull();
    expect(await eventos()).toHaveLength(1);
  });

  // Ponto do Revisor (T-047): o pedido do Asaas que falhou ao criar o Checkout (T-046) já soltou as reservas
  // Dado: o Asaas fora do ar para a Dani, que tentou de novo e comprou; o pedido que falhou chega ao vencimento
  // Quando: a expiração roda
  // Então: ele expira em silêncio: sem fato OrderExpired (e sem e-mail de "pedido expirou" de um pedido que ela já substituiu)
  // E: o pedido que ela pagou depois não é tocado
  it('AC-167: o pedido que falhou ao criar o Checkout expira sem o fato OrderExpired @spec:AC-167', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    gateway.onCreate = () => Promise.reject(new Error('Asaas caiu'));
    expect((await checkout.start({ auth: dani.auth }, { addressId: daniAddress })).status).toBe(502);
    gateway.onCreate = null;
    const falho = await t.prisma.order.findFirstOrThrow({ where: { status: 'PAYMENT_FAILED' } });
    expect(await reservationsOf(falho.id)).toEqual(['RELEASED']);
    const novo = await pedido(dani, daniAddress, [[v.p!, 1]]);
    await vencer(falho.id);
    const { queue, acordou, expiracao } = comFilaFalsa();

    expect(await expiracao.execute()).toBe(1);

    expect(await statusOf(falho.id)).toBe('EXPIRED');
    expect(await eventos()).toEqual([]);
    expect(acordou.vezes).toBe(1);
    expect(queue.sent).toEqual([]);
    expect(await statusOf(novo.orderId)).toBe('PENDING_PAYMENT');
    expect(await reservedOf(v.p!)).toBe(1);
  });

  // Ponto do Revisor (T-047): trava das variantes numa passada só
  // Dado: a Dani com um pedido de uma variante, e outra transação (como a reserva de outro comprador) que trava a
  //        de id MENOR e só depois pede a MAIOR
  // Quando: a Dani refaz o pedido com a outra variante (o pedido antigo expira, soltando a sua), nas duas
  //         combinações: antigo na maior e novo na menor, e o contrário
  // Então: as duas se entendem, sem deadlock (40P01): a Dani trava as variantes soltas e as reservadas juntas, em
  //        ordem de id, antes de mexer em qualquer uma
  it('AC-163: ao substituir o pedido, as variantes soltas e as reservadas são travadas juntas, em ordem de id @spec:AC-163', async () => {
    const [menor, maior] = [v.p!, v.m!].sort() as [string, string];
    for (const [velha, nova] of [[maior, menor], [menor, maior]] as const) {
      await wipeOrders(t.prisma);
      await t.prisma.productVariant.updateMany({ data: { reserved: 0 } });
      const antigo = await pedido(dani, daniAddress, [[velha, 1]]);
      const preco = (await t.prisma.productVariant.findUniqueOrThrow({ where: { id: nova } })).priceCents;
      let substituicao: Promise<unknown> = Promise.resolve();

      await t.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '500ms'`;
        await tx.$executeRaw`UPDATE product_variants SET stock = stock WHERE id = ${menor}::uuid`;
        substituicao = orders.place(draftOf(dani.id, ana.sellerId, nova, preco));
        await esperar(300);
        // Se a Dani já tivesse travado a maior (em duas passadas, ou fora de ordem), esta linha esperaria por ela.
        await tx.$executeRaw`UPDATE product_variants SET stock = stock WHERE id = ${maior}::uuid`;
      });
      const colocado = (await substituicao) as { superseded: { orderId: string }[] };

      expect(colocado.superseded.map((o) => o.orderId), `${velha} -> ${nova}`).toEqual([antigo.orderId]);
      expect(await statusOf(antigo.orderId)).toBe('EXPIRED');
      expect(await reservedOf(velha)).toBe(0);
      expect(await reservedOf(nova)).toBe(1);
    }
  });

  // Dado: o pedido pendente da Dani é pago (a transação do pagamento já o travou) quando ela refaz o pedido
  // Quando: o pagamento é confirmado
  // Então: o pedido pago não é expirado nem solta o estoque (AC-168): quem chegou primeiro vence
  it('AC-168: o pedido que acabou de ser pago não é substituído @spec:AC-168', async () => {
    const antigo = await pedido(dani, daniAddress, [[v.p!, 2]]);
    let substituicao: Promise<unknown> = Promise.resolve();

    await t.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE orders SET status = 'PAID', paid_at = now() WHERE id = ${antigo.orderId}::uuid`;
      substituicao = orders.place(draftOf(dani.id, ana.sellerId, v.m!, 12000));
      await esperar(300);
    });
    const colocado = (await substituicao) as { superseded: unknown[] };

    expect(colocado.superseded).toEqual([]);
    expect(await statusOf(antigo.orderId)).toBe('PAID');
    expect(await reservationsOf(antigo.orderId)).toEqual(['ACTIVE']);
    expect(await reservedOf(v.p!)).toBe(2);
    expect(await reservedOf(v.m!)).toBe(1);
  });

  // Dado: dois pedidos vencidos e a expiração de um deles falha (aqui, a outbox recusa o fato daquele pedido)
  // Quando: a rodada roda
  // Então: o outro expira normalmente, o que falhou continua pendente e entra na rodada seguinte
  it('AC-167: um pedido que falha não segura os outros da rodada @spec:AC-167', async () => {
    const quebrado = await pedido(dani, daniAddress, [[v.p!, 1]]);
    const bom = await pedido(eva, evaAddress, [[v.m!, 1]]);
    await vencer(quebrado.orderId, 5);
    await vencer(bom.orderId, 1);
    const { expiracao } = comFilaFalsa();
    await t.prisma.$executeRawUnsafe(
      `CREATE FUNCTION recusa_evento() RETURNS trigger AS $$ BEGIN IF NEW.aggregate_id = '${quebrado.orderId}'::uuid THEN RAISE EXCEPTION 'outbox fora do ar'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`,
    );
    await t.prisma.$executeRawUnsafe('CREATE TRIGGER recusa_evento BEFORE INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION recusa_evento()');
    try {
      expect(await expiracao.execute()).toBe(1);
    } finally {
      await t.prisma.$executeRawUnsafe('DROP TRIGGER recusa_evento ON outbox_events');
      await t.prisma.$executeRawUnsafe('DROP FUNCTION recusa_evento()');
    }

    expect(await statusOf(bom.orderId)).toBe('EXPIRED');
    expect(await statusOf(quebrado.orderId)).toBe('PENDING_PAYMENT');
    expect(await reservedOf(v.p!)).toBe(1);
    expect(await reservedOf(v.m!)).toBe(0);
    expect(await expiracao.execute()).toBe(1);
    expect(await statusOf(quebrado.orderId)).toBe('EXPIRED');
  });

  // Dado: um pedido PAYMENT_FAILED com a reserva vencida, um sem página de pagamento e um com a reserva ainda viva
  // Quando: a expiração roda
  // Então: os vencidos expiram (só o que tinha página manda cancelar Checkout); o vivo não
  it('AC-167: o pedido com a tentativa falha também expira @spec:AC-167', async () => {
    const comPagina = await pedido(dani, daniAddress, [[v.p!, 1]]);
    await t.prisma.order.update({ where: { id: comPagina.orderId }, data: { status: 'PAYMENT_FAILED' } });
    const semPagina = await pedido(eva, evaAddress, [[v.m!, 1]]);
    await t.prisma.payment.delete({ where: { orderId: semPagina.orderId } });
    await t.prisma.order.update({ where: { id: semPagina.orderId }, data: { status: 'PAYMENT_FAILED' } });
    const fabi = await createPerson(t.prisma, 'Fabi');
    const vivo = await pedido(fabi, await createAddress(t.prisma, fabi.id), [[v.m!, 1]]);
    await vencer(comPagina.orderId);
    await vencer(semPagina.orderId);
    const { queue, expiracao } = comFilaFalsa();

    expect(await expiracao.execute()).toBe(2);

    expect(await statusOf(comPagina.orderId)).toBe('EXPIRED');
    expect(await statusOf(semPagina.orderId)).toBe('EXPIRED');
    expect(await statusOf(vivo.orderId)).toBe('PENDING_PAYMENT');
    // Os dois ainda seguravam estoque (cartão recusado, T-050): expiram com o fato na outbox.
    expect((await eventos()).map((e) => e.aggregateId).sort()).toEqual([comPagina.orderId, semPagina.orderId].sort());
    expect(queue.sent.map((s) => (s.data as { orderId: string }).orderId)).toEqual([comPagina.orderId]);
    expect(await reservedOf(v.p!)).toBe(0);
    expect(await reservedOf(v.m!)).toBe(1);
  });

  // Dado: o Asaas fora do ar para cancelar o Checkout
  // Quando: a expiração roda
  // Então: o pedido expira mesmo assim e o Asaas nem é chamado na expiração; o cancelamento é um job à parte
  // E: esse job falha (a fila tenta de novo, com espera crescente) e, quando o Asaas volta, cancela
  it('AC-167: a falha do Asaas não segura a expiração, e a fila tenta o cancelamento de novo @spec:AC-167', async () => {
    const vencido = await pedido(dani, daniAddress, [[v.p!, 1]]);
    await vencer(vencido.orderId);
    gateway.failCancel = true;
    const { queue, expiracao } = comFilaFalsa();

    expect(await expiracao.execute()).toBe(1);
    expect(await statusOf(vencido.orderId)).toBe('EXPIRED');
    expect(await reservedOf(v.p!)).toBe(0);
    expect(gateway.canceled).toEqual([]);

    const job = queue.sent[0]!;
    const cancelamento = new CancelCheckoutUseCase(gateway.asGateway());
    const trabalhador = new RecordingQueue();
    new CancelCheckoutJob(trabalhador, cancelamento).onModuleInit();
    const registro = trabalhador.workers.get(CANCEL_CHECKOUT_QUEUE)!;
    expect(registro.options).toMatchObject({ retryBackoff: true });
    expect(registro.options!.retryLimit).toBeGreaterThanOrEqual(3);
    expect(registro.options!.retryDelaySeconds).toBeGreaterThan(0);

    await expect(registro.handler(job.data as never)).rejects.toThrow();
    await expect(registro.handler(job.data as never)).rejects.toThrow();
    gateway.failCancel = false;
    await registro.handler(job.data as never);

    expect(gateway.canceled).toEqual([await checkoutIdOf(vencido.orderId)]);
  });

  // Dado: a fila fora do ar na hora de mandar cancelar o Checkout
  // Então: o pedido expira do mesmo jeito (o Checkout vence sozinho em 15 minutos no Asaas)
  it('AC-167: a fila fora do ar não segura a expiração @spec:AC-167', async () => {
    const vencido = await pedido(dani, daniAddress, [[v.p!, 1]]);
    await vencer(vencido.orderId);
    const { queue, expiracao } = comFilaFalsa();
    queue.failSend = true;

    expect(await expiracao.execute()).toBe(1);

    expect(await statusOf(vencido.orderId)).toBe('EXPIRED');
    expect(await reservedOf(v.p!)).toBe(0);
  });

  // Dado: a API inteira, com a fila de verdade (pg-boss; o worker fica desligado, o job espera na fila)
  // Quando: o job de expiração roda para um pedido vencido
  // Então: o job de cancelamento do Checkout dele está na fila real
  // E: as duas filas estão registradas, a de expiração agendada a cada minuto
  it('AC-167: pela fila de verdade, o Checkout do pedido vencido vai para o cancelamento @spec:AC-167', async () => {
    const vencido = await pedido(dani, daniAddress, [[v.p!, 1]]);
    await vencer(vencido.orderId);

    await t.app.get(ExpireOrdersUseCase).execute();

    expect(await cancelJobs()).toEqual([{ orderId: vencido.orderId, checkoutId: await checkoutIdOf(vencido.orderId) }]);

    const fila = new RecordingQueue();
    new ExpireOrdersJob(fila, t.app.get(ExpireOrdersUseCase)).onModuleInit();
    expect([...fila.workers.keys()]).toEqual([EXPIRE_ORDERS_QUEUE]);
    expect(fila.schedules.get(EXPIRE_ORDERS_QUEUE)).toBe('* * * * *');
    expect(EXPIRE_ORDERS_QUEUE).toBe('checkout.expire-orders');
    expect(CANCEL_CHECKOUT_QUEUE).toBe('checkout.cancel-checkout');
  });

  // Sugestão do Revisor (T-044/T-046): a expiração trava na mesma ordem da reserva (pedido, reservas, variantes por id)
  // Dado: um pedido vencido com duas variantes, e uma transação que (como a reserva de um checkout) trava a de id menor e depois pede a maior
  // Quando: a expiração roda no meio dela
  // Então: elas se entendem sem deadlock
  it('AC-167: a expiração trava as variantes na ordem de id, como a reserva @spec:AC-167', async () => {
    const vencido = await pedido(dani, daniAddress, [[v.p!, 1], [v.m!, 1]]);
    await vencer(vencido.orderId);
    const [menor, maior] = [v.p!, v.m!].sort();
    let expiracao: Promise<unknown> = Promise.resolve();

    await t.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '500ms'`;
      await tx.$executeRaw`UPDATE product_variants SET stock = stock WHERE id = ${menor}::uuid`;
      expiracao = orders.expire(vencido.orderId);
      await esperar(300);
      await tx.$executeRaw`UPDATE product_variants SET stock = stock WHERE id = ${maior}::uuid`;
    });
    await expiracao;

    expect(await statusOf(vencido.orderId)).toBe('EXPIRED');
    expect(await reservedOf(v.p!)).toBe(0);
    expect(await reservedOf(v.m!)).toBe(0);
  });

  // Sugestão do Revisor (T-045): o pedido pendente antigo não segura o estoque da própria pessoa
  // Dado: a Dani com um pedido pendente, que muda o carrinho e inicia o pagamento de novo
  // Então: o pedido novo nasce e o antigo expira na mesma hora, sem esperar os 15 minutos: só o novo segura estoque
  // E: o Checkout do antigo vai para o cancelamento (na fila de verdade)
  it('AC-163: o pedido pendente anterior expira quando nasce um novo @spec:AC-163 @spec:AC-167', async () => {
    const antigo = await pedido(dani, daniAddress, [[v.p!, 1]]);
    const outra = await pedido(eva, evaAddress, [[v.p!, 1]]);

    const novo = await pedido(dani, daniAddress, [[v.p!, 2]]);

    expect(novo.orderId).not.toBe(antigo.orderId);
    expect(await statusOf(antigo.orderId)).toBe('EXPIRED');
    expect(await reservationsOf(antigo.orderId)).toEqual(['RELEASED']);
    expect(await statusOf(novo.orderId)).toBe('PENDING_PAYMENT');
    expect(await statusOf(outra.orderId)).toBe('PENDING_PAYMENT');
    expect(await reservedOf(v.p!)).toBe(3);
    // O pedido substituído não é "pedido expirou" para ninguém: sem fato na outbox, nem e-mail de expiração.
    expect(await eventos()).toEqual([]);
    expect(await cancelJobs()).toEqual([{ orderId: antigo.orderId, checkoutId: await checkoutIdOf(antigo.orderId) }]);
  });

  // Dado: a última unidade reservada pelo pedido pendente da própria Dani
  // Quando: ela escolhe outro endereço e inicia o pagamento
  // Então: o pedido novo passa (e não OUT_OF_STOCK pela reserva dela mesma)
  it('AC-163: a reserva do pedido anterior volta para o novo, com 1 unidade @spec:AC-163', async () => {
    await t.prisma.productVariant.update({ where: { id: v.p! }, data: { stock: 1 } });
    const antigo = await pedido(dani, daniAddress, [[v.p!, 1]]);
    expect(await reservedOf(v.p!)).toBe(1);

    const res = await checkout.start({ auth: dani.auth }, { addressId: daniOutroEndereco });

    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.orderId).not.toBe(antigo.orderId);
    expect(await statusOf(antigo.orderId)).toBe('EXPIRED');
    expect(await reservedOf(v.p!)).toBe(1);
  });

  // Dado: pedidos da Dani já pagos ou com a tentativa falha
  // Quando: ela inicia outro pedido
  // Então: só o pendente é substituído; pago e falho ficam como estão
  it('AC-163: pago e falho não são substituídos @spec:AC-163', async () => {
    const pago = await pedido(dani, daniAddress, [[v.p!, 1]]);
    await t.prisma.order.update({ where: { id: pago.orderId }, data: { status: 'PAID', paidAt: new Date() } });
    const falho = await pedido(dani, daniOutroEndereco, [[v.m!, 1]]);
    await t.prisma.order.update({ where: { id: falho.orderId }, data: { status: 'PAYMENT_FAILED' } });

    await pedido(dani, daniAddress, [[v.p!, 2]]);

    expect(await statusOf(pago.orderId)).toBe('PAID');
    expect(await reservationsOf(pago.orderId)).toEqual(['ACTIVE']);
    expect(await statusOf(falho.orderId)).toBe('PAYMENT_FAILED');
    expect(await reservationsOf(falho.orderId)).toEqual(['ACTIVE']);
  });

  // Dado: um pedido pendente da Dani e um pedido novo que não consegue reservar (a última unidade acabou na hora)
  // Então: tudo se desfaz: o pedido pendente anterior continua pendente, com a reserva dele
  it('AC-163: se o pedido novo falha, o anterior continua valendo @spec:AC-163 @spec:AC-161', async () => {
    const antigo = await pedido(dani, daniAddress, [[v.p!, 1]]);
    const address = { recipientName: 'Dani', zipCode: '01310100', street: 'Rua', number: '1', complement: null, district: 'Centro', city: 'São Paulo', state: 'SP' } as const;
    const item = { variantId: v.m!, productTitle: 'Peça', variantLabel: 'M / Preto', imageUrl: null, unitPriceCents: 12000, quantity: 11, totalCents: 132000 };
    const draft: OrderDraft = {
      userId: dani.id,
      address,
      fingerprint: fingerprintOf([item], address),
      sellerOrders: [{ sellerId: ana.sellerId, storeName: 'Loja', items: [item], itemsSubtotalCents: 132000, shippingCents: 0, commissionBps: 1200, commissionCents: 15840, payoutAmountCents: 116160 }],
      itemsTotalCents: 132000,
      shippingTotalCents: 0,
      grandTotalCents: 132000,
      expiresAt: new Date(Date.now() + 900_000),
    };

    await expect(orders.place(draft)).rejects.toBeInstanceOf(InsufficientStockError);

    expect(await statusOf(antigo.orderId)).toBe('PENDING_PAYMENT');
    expect(await reservationsOf(antigo.orderId)).toEqual(['ACTIVE']);
    expect(await reservedOf(v.p!)).toBe(1);
  });
});

describe('US-053 — O cancelamento do Checkout pela fila, com o worker de verdade', () => {
  const asaas = new FakeCheckoutGateway();
  let t: TestApp;

  beforeAll(async () => {
    // Sem env: o worker liga (o padrão), e o job de cancelamento é consumido pelo pg-boss de verdade.
    t = await startTestApp([], { paymentGateway: asaas.asGateway() });
  });

  afterAll(async () => {
    await t?.close();
  });

  // Dado: a API com o worker ligado
  // Quando: um job de cancelamento de Checkout entra na fila
  // Então: o mesmo processo o consome e o Asaas recebe o cancelamento
  it('AC-167: o job de cancelamento percorre a fila real e cancela no Asaas @spec:AC-167', async () => {
    await t.app.get<JobQueue>(JOB_QUEUE).send(CANCEL_CHECKOUT_QUEUE, { orderId: randomUUID(), checkoutId: 'chk_da_fila' });

    await waitFor(() => asaas.canceled.length === 1);

    expect(asaas.canceled).toEqual(['chk_da_fila']);
  });
});
