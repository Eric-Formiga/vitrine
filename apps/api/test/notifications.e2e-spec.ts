import { randomUUID } from 'node:crypto';

import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { MAILER, type Mailer, type OutgoingEmail } from '../src/modules/notifications/application/mailer.port.js';
import { NOTIFICATION_REPOSITORY, type NotificationRepository } from '../src/modules/notifications/application/notification.repository.js';
import { SendOrderEmailsUseCase } from '../src/modules/notifications/application/send-order-emails.use-case.js';
import { ConsoleMailer } from '../src/modules/notifications/infra/console.mailer.js';
import { createPerson, startTestApp, type TestApp, type TestPerson } from './support/admin-test-kit.js';
import { variantIds } from './support/cart-test-kit.js';
import { createAddress, FakeCheckoutGateway, fillCart, setShipping, wipeOrders } from './support/checkout-test-kit.js';
import { createCategory, createStore, insertListedProduct, type TestStore } from './support/product-test-kit.js';
import { FakeStorage } from './support/storage-test-kit.js';

describe('US-058 — Comprador e lojas recebem os e-mails', () => {
  let t: TestApp;
  let emails: SendOrderEmailsUseCase;
  let send: MockInstance<Mailer['send']>;
  let ana: TestStore;
  let bruno: TestStore;
  let dani: TestPerson;
  let address: string;
  const v: Record<string, string> = {};
  const sent = (): OutgoingEmail[] => send.mock.calls.map(([email]) => email);

  beforeAll(async () => {
    t = await startTestApp([], { paymentGateway: new FakeCheckoutGateway().asGateway(), storageGateway: new FakeStorage() });
    emails = t.app.get(SendOrderEmailsUseCase);
    const mailer = t.app.get<Mailer>(MAILER);
    expect(mailer).toBeInstanceOf(ConsoleMailer);
    send = vi.spyOn(mailer, 'send');
    const categoria = await createCategory(t.prisma, 'vestidos');
    ana = await createStore(t, 'Ana', categoria);
    bruno = await createStore(t, 'Bruno', categoria);
    await setShipping(t.prisma, ana.sellerId, { rateCents: 1590 });
    await setShipping(t.prisma, bruno.sellerId, { rateCents: 2000 });
    const vestido = await insertListedProduct(t.prisma, ana, { slug: 'vestido', title: 'Vestido Midi', categoryId: categoria, variants: [{ size: 'M', priceCents: 12990, stock: 5 }] });
    const saia = await insertListedProduct(t.prisma, bruno, { slug: 'saia', title: 'Saia Plissada', categoryId: categoria, variants: [{ size: 'P', priceCents: 5000, stock: 5 }] });
    Object.assign(v, { vestido: (await variantIds(t.prisma, vestido))['M/Preto'], saia: (await variantIds(t.prisma, saia))['P/Preto'] });
    dani = await createPerson(t.prisma, 'Dani');
    address = await createAddress(t.prisma, dani.id);
  });

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    send.mockClear();
    send.mockImplementation(async () => {});
    await t.prisma.notification.deleteMany();
    await wipeOrders(t.prisma);
    await t.prisma.cartItem.deleteMany();
    await t.prisma.productVariant.updateMany({ data: { reserved: 0 } });
  });

  /** Um pedido de verdade, pelo checkout, com as duas lojas. */
  async function placeOrder(): Promise<string> {
    await fillCart(t.prisma, dani.id, [{ variantId: v.vestido!, quantity: 1 }, { variantId: v.saia!, quantity: 2 }]);
    const res = await request(t.app.getHttpServer()).post('/v1/checkout').set('authorization', dani.auth).set('idempotency-key', randomUUID()).send({ addressId: address });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.orderId as string;
  }

  async function markPaid(orderId: string): Promise<void> {
    const paidAt = new Date('2026-12-21T13:30:00Z');
    await t.prisma.order.update({ where: { id: orderId }, data: { status: 'PAID', paidAt } });
    await t.prisma.sellerOrder.updateMany({ where: { orderId }, data: { status: 'AWAITING_SHIPMENT', shipDeadlineAt: new Date('2026-12-24T23:59:00-03:00') } });
  }

  const emailOf = async (userId: string) => (await t.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } })).email;

  // Dado: um evento OrderPaid de um pedido com duas lojas
  // Quando: o trabalhador das notificações o processa
  // Então: 1 e-mail ao comprador, com o resumo por loja, e 1 a cada loja, com os itens dela e o prazo
  // E: todo e-mail tem a versão em texto, o link do pedido e o rodapé; valores em reais e datas de Brasília
  it('AC-178: pedido pago gera 1 e-mail ao comprador e 1 por loja @spec:AC-178 @spec:US-058', async () => {
    const orderId = await placeOrder();
    await markPaid(orderId);

    await emails.execute('OrderPaid', { eventId: randomUUID(), orderId });

    const [paraDani, ...paraLojas] = sent();
    expect(sent()).toHaveLength(3);
    expect(paraDani!.to).toBe(await emailOf(dani.id));
    expect(paraDani!.subject).toBe('Pedido VT-000001 confirmado');
    expect(paraDani!.text).toContain('Ana');
    expect(paraDani!.text).toContain('Bruno');
    expect(paraDani!.text).toMatch(/R\$\s129,90/);
    expect(paraDani!.text).toContain(`/checkout/confirmacao?pedido=${orderId}`);
    expect(paraDani!.html).toContain('Vitrine');
    const lojas = await t.prisma.seller.findMany({ where: { id: { in: [ana.sellerId, bruno.sellerId] } }, select: { id: true, user: { select: { email: true } } } });
    expect(paraLojas.map((e) => e.to).sort()).toEqual(lojas.map((l) => l.user.email).sort());
    const daAna = paraLojas.find((e) => e.text.includes('Vestido Midi'))!;
    expect(daAna.text).not.toContain('Saia Plissada');
    expect(daAna.text).toContain('24/12/2026');
    for (const email of sent()) expect(email.text.length).toBeGreaterThan(0);

    // Comprador com a conta excluída: as lojas ainda recebem, para enviar o pedido.
    send.mockClear();
    await t.prisma.user.update({ where: { id: dani.id }, data: { deletedAt: new Date() } });
    try {
      await emails.execute('OrderPaid', { eventId: randomUUID(), orderId });
      expect(sent().map((e) => e.to).sort()).toEqual(lojas.map((l) => l.user.email).sort());
    } finally {
      await t.prisma.user.update({ where: { id: dani.id }, data: { deletedAt: null } });
    }
  });

  // Dado: o mesmo OrderPaid processado duas vezes, e um envio que falha no meio
  // Quando: o trabalhador roda de novo
  // Então: nenhum e-mail sai em dobro, e a nova tentativa manda só o que faltou
  // E: a fila do evento tenta até 5 vezes, com espera crescente
  it('AC-179: e-mail não sai duas vezes @spec:AC-179', async () => {
    const orderId = await placeOrder();
    await markPaid(orderId);
    const eventId = randomUUID();

    // O segundo envio (primeira loja) falha: o evento volta para a fila.
    send.mockImplementationOnce(async () => {}).mockRejectedValueOnce(new Error('o Resend respondeu 500'));
    await expect(emails.execute('OrderPaid', { eventId, orderId })).rejects.toThrow('500');
    expect(sent()).toHaveLength(2);

    await emails.execute('OrderPaid', { eventId, orderId });
    await emails.execute('OrderPaid', { eventId, orderId });
    const destinatarios = sent().map((e) => e.to);
    expect(destinatarios).toHaveLength(4); // 1 + 1 que falhou + as 2 lojas na nova tentativa
    expect(new Set(destinatarios.slice(2)).size).toBe(2);
    expect(destinatarios.slice(2)).not.toContain(destinatarios[0]);
    expect(await t.prisma.notification.count({ where: { sentAt: { not: null } } })).toBe(3);
    // A nova tentativa do e-mail que falhou leva a mesma chave ao provedor.
    expect(sent()[2]!.idempotencyKey).toBe(sent()[1]!.idempotencyKey);
    expect(new Set(sent().map((e) => e.idempotencyKey)).size).toBe(3);
    // LGPD: a tabela guarda o hash do destinatário, nunca o e-mail.
    const chaves = await t.prisma.notification.findMany({ select: { key: true } });
    for (const { key } of chaves) expect(key).toMatch(/^notification:[0-9a-f-]{36}:order-paid-(buyer|seller):[0-9a-f]{64}$/);

    const [fila] = await t.prisma.$queryRaw<{ retry_limit: number; retry_backoff: boolean }[]>`SELECT retry_limit, retry_backoff FROM pgboss.queue WHERE name = 'events.OrderPaid'`;
    expect(fila).toEqual({ retry_limit: 5, retry_backoff: true });
  });

  // Dado: os eventos OrderExpired e LatePaymentRefunded
  // Quando: o trabalhador os processa
  // Então: "pagamento não concluído" com o link do carrinho, e "Pix devolvido" com o valor e o motivo
  // E: sem a chave do Resend, vão para o log, e a API sobe normalmente
  it('AC-180: pagamento não concluído e Pix devolvido @spec:AC-180', async () => {
    const orderId = await placeOrder();
    await t.prisma.order.update({ where: { id: orderId }, data: { status: 'EXPIRED' } });
    await emails.execute('OrderExpired', { eventId: randomUUID(), orderId });
    expect(sent()[0]!.subject).toBe('Pagamento não concluído');
    expect(sent()[0]!.text).toContain('/carrinho');

    // Sem o estorno gravado no pagamento (valor, data e motivo), não há o que contar: nenhum e-mail.
    await emails.execute('LatePaymentRefunded', { eventId: randomUUID(), orderId });
    expect(sent()).toHaveLength(1);

    const refundedAt = new Date('2026-12-21T15:30:00.000Z');
    await t.prisma.payment.update({
      where: { orderId },
      data: { status: 'REFUNDED', amountRefundedCents: 26580, refundedAt, refundReason: 'LATE_PAYMENT' },
    });
    await emails.execute('LatePaymentRefunded', { eventId: randomUUID(), orderId });
    const devolvido = sent()[1]!;
    expect(devolvido.to).toBe(await emailOf(dani.id));
    expect(devolvido.text).toMatch(/R\$\s265,80/);
    expect(devolvido.text).toContain('reserva');
  });

  // Sugestão do Revisor (T-052): o e-mail do Pix devolvido lê os dados congelados no estorno
  // Dado: o estorno gravado, e o pagamento mexido depois (um RECEIVED atrasado muda o updated_at)
  // Quando: o e-mail é montado de novo (nova tentativa do mesmo evento)
  // Então: o corpo é idêntico: o Resend recusaria um corpo diferente para a mesma chave de idempotência
  // E: o motivo conta o que aconteceu (valor diferente do pedido, não "chegou tarde")
  it('AC-175: o e-mail do estorno sai igual em toda tentativa e conta o motivo certo @spec:AC-175', async () => {
    const orderId = await placeOrder();
    await t.prisma.payment.update({
      where: { orderId },
      data: { status: 'REFUNDED', amountRefundedCents: 26580, refundedAt: new Date('2026-12-21T15:30:00.000Z'), refundReason: 'AMOUNT_MISMATCH' },
    });
    const eventId = randomUUID();
    await emails.execute('LatePaymentRefunded', { eventId, orderId });
    const primeiro = sent().at(-1)!;

    await t.prisma.$executeRaw`UPDATE payments SET updated_at = now() + interval '1 hour' WHERE order_id = ${orderId}::uuid`;
    const lido = await t.app.get<NotificationRepository>(NOTIFICATION_REPOSITORY).latePaymentRefunded(orderId);

    expect(lido!.data.refundedAt).toEqual(new Date('2026-12-21T15:30:00.000Z'));
    expect(lido!.data.amountCents).toBe(26580);
    expect(primeiro.text).toContain('valor pago foi diferente');
    expect(primeiro.text).not.toContain('reserva');
    expect(primeiro.text).toContain('21/12/2026');
  });
});
