import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import { Inject, Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmPaymentUseCase } from '../src/modules/checkout/application/confirm-payment.use-case.js';
import { PAYMENT_CONFIRMATION_REPOSITORY, type PaymentConfirmationRepository } from '../src/modules/checkout/application/payment-confirmation.repository.js';
import {
  REFUND_LATE_PAYMENT_QUEUE,
  REFUND_RETRY,
  type RefundLatePaymentJobData,
  RefundLatePaymentJob,
  RefundLatePaymentUseCase,
} from '../src/modules/checkout/application/refund-late-payment.use-case.js';
import { PaymentEvents } from '../src/modules/payments/application/payment-events.js';
import { RefundNotAllowedError } from '../src/modules/payments/domain/payment-errors.js';
import { OutboxRelay } from '../src/shared/outbox/outbox-relay.js';
import { JOB_QUEUE, type JobQueue, type WorkOptions } from '../src/shared/queue/job-queue.port.js';
import { createApp } from '../src/create-app.js';
import { createPerson, startTestApp, type TestApp, type TestPerson } from './support/admin-test-kit.js';
import { asaasPayment, FakeAsaas, notifyAsaas, WEBHOOK_TOKEN } from './support/asaas-webhook-kit.js';
import { variantIds } from './support/cart-test-kit.js';
import { createAddress, fillCart, setShipping, wipeOrders } from './support/checkout-test-kit.js';
import { createCategory, createStore, insertListedProduct } from './support/product-test-kit.js';
import { startTestDatabase } from './support/postgres-container.js';
import { FakeStorage } from './support/storage-test-kit.js';

/** Uma fila que só anota o que foi enfileirado e quem se registrou para trabalhar nela. */
class RecordingQueue implements JobQueue {
  readonly sent: { queue: string; data: unknown }[] = [];
  readonly workers = new Map<string, { options?: WorkOptions<never> }>();
  failSend = false;

  async send(queue: string, data: object): Promise<string | null> {
    if (this.failSend) throw new Error('fila fora do ar');
    this.sent.push({ queue, data });
    return `job-${this.sent.length}`;
  }

  work<T = unknown>(queue: string, _handler: (data: T) => Promise<void>, options?: WorkOptions<T>): void {
    this.workers.set(queue, { options: options as WorkOptions<never> });
  }

  schedule(): void {}

  isReady(): boolean {
    return true;
  }
}

async function waitFor(condition: () => boolean | Promise<boolean>, timeoutMs = 20_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > end) throw new Error('condição não atingida a tempo');
    await sleep(100);
  }
}

describe('US-056 — Pix pago tarde volta para quem pagou', () => {
  let t: TestApp;
  const asaas = new FakeAsaas();
  let refund: RefundLatePaymentUseCase;
  let dani: TestPerson;
  let address: string;
  const v: Record<string, string> = {};

  beforeAll(async () => {
    // Sem worker: o job do estorno fica na fila e o teste o roda na mão, quando e quantas vezes quiser.
    t = await startTestApp([], {
      paymentGateway: asaas.asGateway(),
      storageGateway: new FakeStorage(),
      env: { ASAAS_WEBHOOK_TOKEN: WEBHOOK_TOKEN, RUN_WORKER: 'false' },
    });
    refund = t.app.get(RefundLatePaymentUseCase);
    const categoria = await createCategory(t.prisma, 'vestidos');
    const ana = await createStore(t, 'Ana', categoria);
    const bruno = await createStore(t, 'Bruno', categoria);
    await setShipping(t.prisma, ana.sellerId, { rateCents: 1590 });
    await setShipping(t.prisma, bruno.sellerId, { rateCents: 2000 });
    const vestido = await insertListedProduct(t.prisma, ana, { slug: 'vestido', categoryId: categoria, variants: [{ size: 'M', priceCents: 10000, stock: 5 }] });
    const saia = await insertListedProduct(t.prisma, bruno, { slug: 'saia', categoryId: categoria, variants: [{ size: 'P', priceCents: 5000, stock: 5 }] });
    Object.assign(v, { vestido: (await variantIds(t.prisma, vestido))['M/Preto'], saia: (await variantIds(t.prisma, saia))['P/Preto'] });
    dani = await createPerson(t.prisma, 'Dani');
    address = await createAddress(t.prisma, dani.id);
  });

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    asaas.reset();
    await t.prisma.outboxEvent.deleteMany();
    await t.prisma.$executeRaw`DELETE FROM pgboss.job WHERE name = ${REFUND_LATE_PAYMENT_QUEUE}`;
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

  /** O pedido como a expiração (T-047) o deixa: EXPIRED, reservas soltas e estoque devolvido. */
  async function expire(orderId: string): Promise<void> {
    await t.prisma.order.update({ where: { id: orderId }, data: { status: 'EXPIRED' } });
    await t.prisma.stockReservation.updateMany({ where: { orderId }, data: { status: 'RELEASED' } });
    await t.prisma.productVariant.updateMany({ data: { reserved: 0 } });
  }

  async function pay(orderId: string, amountCents: number, overrides = {}, event = 'PAYMENT_RECEIVED') {
    const payment = asaasPayment(orderId, amountCents, overrides);
    asaas.payments.set(payment.id, payment);
    expect((await notifyAsaas(t, randomUUID(), event, payment.id)).status).toBe(200);
    return payment;
  }

  const jobs = async () =>
    (await t.prisma.$queryRaw<{ data: RefundLatePaymentJobData }[]>`SELECT data FROM pgboss.job WHERE name = ${REFUND_LATE_PAYMENT_QUEUE} ORDER BY created_on`).map((j) => j.data);
  const eventos = () => t.prisma.outboxEvent.findMany({ where: { type: 'LatePaymentRefunded' }, select: { aggregateId: true } });
  const orderOf = (id: string) => t.prisma.order.findUniqueOrThrow({ where: { id }, include: { payment: true, reservations: true } });
  const stockOf = async (variantId: string) => t.prisma.productVariant.findUniqueOrThrow({ where: { id: variantId }, select: { stock: true, reserved: true } });

  // Dado: um pedido EXPIRED, com as reservas já liberadas
  // Quando: chega o aviso de pagamento recebido e a reconsulta confirma
  // Então: o pagamento é estornado por inteiro no Asaas, o payments fica REFUNDED com o valor estornado, e o pedido continua EXPIRED, sem baixar estoque
  // E: o fato LatePaymentRefunded vai para a outbox
  it('AC-175: o Pix pago depois da expiração é estornado por inteiro @spec:AC-175 @spec:US-056', async () => {
    const { id, total } = await placeOrder();
    await expire(id);
    const payment = await pay(id, total);

    // O webhook só enfileira: responde rápido, sem esperar o Asaas.
    expect(await jobs()).toEqual([{ orderId: id, asaasPaymentId: payment.id, reason: 'LATE_PAYMENT' }]);
    expect(asaas.refunds).toEqual([]);
    expect((await orderOf(id)).status).toBe('EXPIRED');

    await refund.execute((await jobs())[0]!);

    expect(asaas.refunds).toEqual([{ paymentId: payment.id, amountCents: total, description: expect.stringContaining('depois que a reserva') }]);
    const order = await orderOf(id);
    expect(order.status).toBe('EXPIRED');
    expect(order.paidAt).toBeNull();
    expect(order.payment).toMatchObject({ status: 'REFUNDED', amountRefundedCents: total, refundReason: 'LATE_PAYMENT', asaasPaymentId: payment.id });
    expect(order.payment!.refundedAt).not.toBeNull();
    expect(order.reservations.every((r) => r.status === 'RELEASED')).toBe(true);
    expect(await stockOf(v.vestido!)).toEqual({ stock: 5, reserved: 0 });
    expect(await stockOf(v.saia!)).toEqual({ stock: 5, reserved: 0 });
    expect((await eventos()).map((e) => e.aggregateId)).toEqual([id]);
  });

  // Dado: o mesmo pagamento tardio avisado várias vezes, e o job rodando mais de uma vez, até ao mesmo tempo
  // Então: o Asaas estorna uma vez só, o payments grava uma vez, e o fato sai uma vez
  it('AC-175: o mesmo pagamento nunca é estornado duas vezes @spec:AC-175', async () => {
    const { id, total } = await placeOrder();
    await expire(id);
    const payment = await pay(id, total);
    await notifyAsaas(t, randomUUID(), 'PAYMENT_RECEIVED', payment.id);
    await notifyAsaas(t, randomUUID(), 'PAYMENT_CONFIRMED', payment.id);
    const job = (await jobs())[0]!;

    await Promise.allSettled([refund.execute(job), refund.execute(job), refund.execute(job)]);
    await refund.execute(job);
    await refund.execute(job);

    expect(asaas.refunds).toHaveLength(1);
    expect((await orderOf(id)).payment).toMatchObject({ status: 'REFUNDED', amountRefundedCents: total });
    expect(await eventos()).toHaveLength(1);
  });

  // Dado: o Asaas recusando o estorno logo depois do recebimento ("Tente novamente em alguns instantes")
  // Quando: o job tenta
  // Então: o erro sobe (a fila tenta de novo) e nada é gravado; quando o Asaas aceita, tudo se grava uma vez
  it('AC-175: a recusa temporária do Asaas faz a fila tentar de novo @spec:AC-175', async () => {
    const { id, total } = await placeOrder();
    await expire(id);
    await pay(id, total);
    const job = (await jobs())[0]!;
    asaas.refusals = 2;

    await expect(refund.execute(job)).rejects.toBeInstanceOf(RefundNotAllowedError);
    await expect(refund.execute(job)).rejects.toBeInstanceOf(RefundNotAllowedError);
    expect((await orderOf(id)).payment!.status).toBe('PENDING');
    expect(await eventos()).toEqual([]);

    await refund.execute(job);

    expect((await orderOf(id)).payment).toMatchObject({ status: 'REFUNDED', amountRefundedCents: total });
    expect(asaas.refunds).toHaveLength(1);
    expect(await eventos()).toHaveLength(1);
  });

  // Dado: o Asaas já estornou (a tentativa anterior foi aceita, mas o servidor caiu antes de gravar)
  // Quando: o job roda de novo
  // Então: não estorna outra vez; só grava o que faltava, e o fato sai
  // E: com um estorno parcial anterior, estorna só o que sobrou
  it('AC-175: o que o Asaas já estornou não é estornado outra vez @spec:AC-175', async () => {
    const { id, total } = await placeOrder();
    await expire(id);
    const payment = await pay(id, total);
    asaas.payments.set(payment.id, { ...payment, refundedAmountCents: total, status: 'REFUNDED' });
    await refund.execute((await jobs())[0]!);
    expect(asaas.refunds).toEqual([]);
    expect((await orderOf(id)).payment).toMatchObject({ status: 'REFUNDED', amountRefundedCents: total });
    expect(await eventos()).toHaveLength(1);

    await t.prisma.cartItem.deleteMany();
    const segundo = await placeOrder();
    await expire(segundo.id);
    const parcial = await pay(segundo.id, segundo.total, { id: 'pay_parcial', refundedAmountCents: 3000 });
    await refund.execute({ orderId: segundo.id, asaasPaymentId: parcial.id, reason: 'LATE_PAYMENT' });
    expect(asaas.refunds).toEqual([{ paymentId: 'pay_parcial', amountCents: segundo.total - 3000, description: expect.any(String) }]);
    expect((await orderOf(segundo.id)).payment).toMatchObject({ status: 'REFUNDED', amountRefundedCents: segundo.total });
  });

  // Dado: um pagamento de valor diferente do total do pedido (a sugestão do Revisor da T-050), a mais
  // Quando: o aviso chega e a reconsulta confirma
  // Então: o pedido não muda (continua aguardando, com as reservas), o que foi pago é estornado por inteiro, e o fato sai com o motivo certo
  it('AC-175: o valor diferente do total também volta para quem pagou @spec:AC-175', async () => {
    const { id, total } = await placeOrder();
    const payment = await pay(id, total + 500, { id: 'pay_a_mais' });
    expect(await jobs()).toEqual([{ orderId: id, asaasPaymentId: 'pay_a_mais', reason: 'AMOUNT_MISMATCH' }]);

    await refund.execute((await jobs())[0]!);

    expect(asaas.refunds).toEqual([{ paymentId: payment.id, amountCents: total + 500, description: expect.stringContaining('valor diferente') }]);
    const order = await orderOf(id);
    expect(order.status).toBe('PENDING_PAYMENT');
    expect(order.reservations.every((r) => r.status === 'ACTIVE')).toBe(true);
    expect(order.payment).toMatchObject({ status: 'REFUNDED', amountRefundedCents: total + 500, refundReason: 'AMOUNT_MISMATCH' });
    expect(await eventos()).toHaveLength(1);
  });

  // Dado: um pedido que o Asaas falhou ao criar (T-046): PAYMENT_FAILED, sem reserva ativa
  // Quando: um pagamento chega para ele
  // Então: é estornado, e o pedido continua PAYMENT_FAILED
  it('AC-175: pagamento de pedido sem reserva ativa é estornado @spec:AC-175', async () => {
    const { id, total } = await placeOrder();
    await t.prisma.order.update({ where: { id }, data: { status: 'PAYMENT_FAILED' } });
    await t.prisma.stockReservation.updateMany({ where: { orderId: id }, data: { status: 'RELEASED' } });
    await t.prisma.productVariant.updateMany({ data: { reserved: 0 } });
    await pay(id, total, { id: 'pay_sem_reserva' });

    await refund.execute((await jobs())[0]!);

    const order = await orderOf(id);
    expect([order.status, order.payment!.status]).toEqual(['PAYMENT_FAILED', 'REFUNDED']);
    expect(await stockOf(v.saia!)).toEqual({ stock: 5, reserved: 0 });
  });

  // Dado: pedidos pagos normalmente, e o mesmo aviso repetido
  // Então: nenhum estorno é enfileirado
  it('AC-175: pagamento que paga o pedido não gera estorno @spec:AC-175', async () => {
    const { id, total } = await placeOrder();
    const payment = await pay(id, total);
    await notifyAsaas(t, randomUUID(), 'PAYMENT_RECEIVED', payment.id);

    expect((await orderOf(id)).status).toBe('PAID');
    expect(await jobs()).toEqual([]);
    expect(asaas.refunds).toEqual([]);
    expect(await eventos()).toEqual([]);
  });

  // Dado: a cobrança que o Asaas reconsulta não é deste pedido, ou ainda não foi paga
  // Então: nada é estornado: o dinheiro só volta de uma cobrança paga e do pedido certo
  it('AC-175: só estorna cobrança paga e do pedido certo @spec:AC-175', async () => {
    const { id, total } = await placeOrder();
    await expire(id);
    await t.prisma.cartItem.deleteMany();
    const outra = await placeOrder();
    const deOutroPedido = asaasPayment(outra.id, total, { id: 'pay_de_outro' });
    asaas.payments.set(deOutroPedido.id, deOutroPedido);
    await refund.execute({ orderId: id, asaasPaymentId: 'pay_de_outro', reason: 'LATE_PAYMENT' });

    const pendente = asaasPayment(id, total, { id: 'pay_pendente', status: 'PENDING', receivedOn: null, confirmedOn: null });
    asaas.payments.set(pendente.id, pendente);
    await refund.execute({ orderId: id, asaasPaymentId: 'pay_pendente', reason: 'LATE_PAYMENT' });

    expect(asaas.refunds).toEqual([]);
    expect((await orderOf(id)).payment!.status).toBe('PENDING');
    expect(await eventos()).toEqual([]);
  });

  // Dado: a fila fora do ar quando chega o pagamento tardio
  // Então: o erro sobe (o aviso não é dado como processado e o Asaas o reenvia), em vez de só um log
  it('AC-175: se a fila falhar, o aviso falha e será reenviado @spec:AC-175', async () => {
    const { id, total } = await placeOrder();
    await expire(id);
    const queue = new RecordingQueue();
    queue.failSend = true;
    const confirmacao = new ConfirmPaymentUseCase(t.app.get<PaymentConfirmationRepository>(PAYMENT_CONFIRMATION_REPOSITORY), t.app.get(PaymentEvents), t.app.get(OutboxRelay), queue);
    const payment = asaasPayment(id, total);

    await expect(confirmacao.execute({ eventType: 'PAYMENT_RECEIVED', payment })).rejects.toThrow('fila fora do ar');

    queue.failSend = false;
    await confirmacao.execute({ eventType: 'PAYMENT_RECEIVED', payment });
    expect(queue.sent).toEqual([{ queue: REFUND_LATE_PAYMENT_QUEUE, data: { orderId: id, asaasPaymentId: payment.id, reason: 'LATE_PAYMENT' } }]);
  });

  describe('o job e o alerta', () => {
    afterEach(() => vi.restoreAllMocks());

    // Dado: o job registrado na fila
    // Então: tem novas tentativas com espera crescente a partir de poucos segundos, e o alerta no log quando esgotam
    it('AC-175: o job tem novas tentativas e, esgotadas, alerta no log @spec:AC-175', () => {
      const fila = new RecordingQueue();
      new RefundLatePaymentJob(fila, refund).onModuleInit();
      const registro = fila.workers.get(REFUND_LATE_PAYMENT_QUEUE)!;
      expect(REFUND_LATE_PAYMENT_QUEUE).toBe('checkout.refund-late-payment');
      expect(registro.options).toMatchObject({ retryLimit: REFUND_RETRY.retryLimit, retryDelaySeconds: REFUND_RETRY.retryDelaySeconds, retryBackoff: true });
      expect(REFUND_RETRY.retryLimit).toBeGreaterThanOrEqual(5);
      expect(REFUND_RETRY.retryDelaySeconds).toBeLessThanOrEqual(30);

      const erro = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      void registro.options!.onExhausted!({ orderId: 'pedido-1', asaasPaymentId: 'pay_1', reason: 'LATE_PAYMENT' } as never, new Error('Asaas recusou'));

      expect(erro).toHaveBeenCalledOnce();
      expect(erro.mock.calls[0]![0]).toMatchObject({ orderId: 'pedido-1', asaasPaymentId: 'pay_1', msg: expect.stringContaining('ALERTA') });
    });
  });


  // Dado: um pedido já pago por uma cobrança
  // Quando: chega uma segunda cobrança paga, do mesmo pedido (a pessoa pagou duas vezes)
  // Então: a segunda é estornada por inteiro; o pedido e o pagamento que valeu ficam como estão
  it('AC-175: o segundo pagamento de um pedido já pago é estornado @spec:AC-175', async () => {
    const { id, total } = await placeOrder();
    const primeiro = await pay(id, total, { id: 'pay_primeiro' });
    const segundo = await pay(id, total, { id: 'pay_segundo' });

    const [job] = await jobs();
    expect(job).toEqual({ orderId: id, asaasPaymentId: segundo.id, reason: 'DUPLICATE_PAYMENT' });
    await refund.execute(job!);

    expect(asaas.refunds).toEqual([{ paymentId: segundo.id, amountCents: total, description: expect.stringContaining('Segundo pagamento') }]);
    const order = await orderOf(id);
    expect([order.status, order.payment!.status, order.payment!.asaasPaymentId]).toEqual(['PAID', 'RECEIVED', primeiro.id]);
    expect(await eventos()).toEqual([]);
    // O mesmo aviso repetido não cria outro job.
    expect((await notifyAsaas(t, randomUUID(), 'PAYMENT_RECEIVED', segundo.id)).status).toBe(200);
    expect(await jobs()).toHaveLength(1);
  });
});

// A fila de verdade (pg-boss): a última tentativa que falha chama o alerta, e a que dá certo na segunda não alerta.
const visto = { tentativas: 0, alertas: [] as unknown[] };

@Injectable()
class JobDoEstornoDeTeste implements OnModuleInit {
  constructor(@Inject(JOB_QUEUE) private readonly queue: JobQueue) {}

  onModuleInit(): void {
    this.queue.work<{ n: number }>(
      'teste-estorno-esgota',
      async () => {
        visto.tentativas += 1;
        throw new Error('o Asaas ainda não liberou');
      },
      { retryLimit: 2, retryDelaySeconds: 1, retryBackoff: false, onExhausted: (data, error) => void visto.alertas.push([data, String(error)]) },
    );
  }
}

@Module({ providers: [JobDoEstornoDeTeste] })
class JobDoEstornoDeTesteModule {}

describe('US-056 — Esgotadas as tentativas, o alerta sai', () => {
  it('AC-175: com a fila de verdade, só a última tentativa falha alerta, uma vez @spec:AC-175', async () => {
    const db = await startTestDatabase();
    const app = await createApp({ env: { ...process.env, DATABASE_URL: db.url, RUN_WORKER: 'true' }, imports: [JobDoEstornoDeTesteModule] });
    try {
      await app.init();
      await app.get<JobQueue>(JOB_QUEUE).send('teste-estorno-esgota', { n: 1 });

      await waitFor(() => visto.tentativas === 3);
      await sleep(1500);

      expect(visto.tentativas).toBe(3);
      expect(visto.alertas).toEqual([[{ n: 1 }, 'Error: o Asaas ainda não liberou']]);
    } finally {
      await app.close();
      await db.stop();
    }
  });
});

describe('US-056 — O estorno pela fila de verdade, de ponta a ponta', () => {
  let t: TestApp;
  const asaas = new FakeAsaas();

  beforeAll(async () => {
    t = await startTestApp([], { paymentGateway: asaas.asGateway(), storageGateway: new FakeStorage(), env: { ASAAS_WEBHOOK_TOKEN: WEBHOOK_TOKEN } });
  });

  afterAll(async () => {
    await t?.close();
  });

  // Dado: a API com o worker ligado e um pedido expirado
  // Quando: o aviso do pagamento chega pelo webhook
  // Então: o job é consumido pela fila, o Asaas estorna e o pagamento fica REFUNDED, sem ninguém rodar nada na mão
  it('AC-175: do aviso ao estorno, sem intervenção @spec:AC-175', async () => {
    const categoria = await createCategory(t.prisma, 'blusas');
    const loja = await createStore(t, 'Carla', categoria);
    await setShipping(t.prisma, loja.sellerId, { rateCents: 1000 });
    const produto = await insertListedProduct(t.prisma, loja, { slug: 'blusa', categoryId: categoria, variants: [{ size: 'M', priceCents: 8000, stock: 3 }] });
    const variante = (await variantIds(t.prisma, produto))['M/Preto']!;
    const eva = await createPerson(t.prisma, 'Eva');
    const endereco = await createAddress(t.prisma, eva.id);
    await fillCart(t.prisma, eva.id, [{ variantId: variante, quantity: 1 }]);
    const res = await request(t.app.getHttpServer()).post('/v1/checkout').set('authorization', eva.auth).set('idempotency-key', randomUUID()).send({ addressId: endereco });
    expect(res.status).toBe(201);
    await t.prisma.order.update({ where: { id: res.body.orderId }, data: { status: 'EXPIRED' } });
    await t.prisma.stockReservation.updateMany({ where: { orderId: res.body.orderId }, data: { status: 'RELEASED' } });
    const total = (await t.prisma.order.findUniqueOrThrow({ where: { id: res.body.orderId } })).grandTotalCents;
    const payment = asaasPayment(res.body.orderId, total);
    asaas.payments.set(payment.id, payment);

    await notifyAsaas(t, randomUUID(), 'PAYMENT_RECEIVED', payment.id);

    await waitFor(async () => (await t.prisma.payment.findUniqueOrThrow({ where: { orderId: res.body.orderId } })).status === 'REFUNDED');
    expect(asaas.refunds).toHaveLength(1);
    expect((await t.prisma.order.findUniqueOrThrow({ where: { id: res.body.orderId } })).status).toBe('EXPIRED');
    expect(await t.prisma.outboxEvent.count({ where: { type: 'LatePaymentRefunded', aggregateId: res.body.orderId } })).toBe(1);
  });
});
