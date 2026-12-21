import { randomUUID } from 'node:crypto';

import request from 'supertest';

import type {
  CreateCheckoutInput,
  HostedCheckout,
  PaymentGateway,
} from '../../src/modules/payments/application/payment-gateway.port.js';
import type { JobQueue, WorkOptions } from '../../src/shared/queue/job-queue.port.js';
import type { TestApp } from './admin-test-kit.js';

// Kit dos testes do checkout: um "Asaas" falso que só cria o Checkout, e os dados prontos
// (carrinho, endereço, frete) direto no banco.

/**
 * Faz o papel do Asaas na criação do Checkout hospedado. Guarda o que a API pediu, para os testes
 * conferirem referência, itens e validade.
 */
export class FakeCheckoutGateway implements Pick<PaymentGateway, 'createCheckout' | 'cancelCheckout'> {
  readonly created: CreateCheckoutInput[] = [];
  /** Roda no instante em que o Asaas é chamado: o teste olha o banco e prova que o pedido já estava gravado. */
  onCreate: ((input: CreateCheckoutInput) => Promise<void>) | null = null;
  /** Os Checkouts cancelados, em ordem. */
  readonly canceled: string[] = [];
  /** Liga para o cancelamento falhar, como o Asaas fora do ar. */
  failCancel = false;
  /** O id do próximo Checkout (para provocar um id repetido); depois volta ao automático. */
  nextCheckoutId: string | null = null;

  async createCheckout(input: CreateCheckoutInput): Promise<HostedCheckout> {
    await this.onCreate?.(input);
    this.created.push(input);
    const id = this.nextCheckoutId ?? `chk_teste_${this.created.length}`;
    this.nextCheckoutId = null;
    return {
      id,
      url: `https://sandbox.asaas.com/checkoutSession/show/${id}`,
      methods: ['PIX', 'CREDIT_CARD'],
      reference: input.reference,
    };
  }

  async cancelCheckout(checkoutId: string): Promise<void> {
    if (this.failCancel) throw new Error('Asaas fora do ar no cancelamento');
    this.canceled.push(checkoutId);
  }

  reset(): void {
    this.created.length = 0;
    this.canceled.length = 0;
    this.onCreate = null;
    this.failCancel = false;
    this.nextCheckoutId = null;
  }

  asGateway(): PaymentGateway {
    return this as unknown as PaymentGateway;
  }
}

export interface CheckoutCaller {
  auth?: string;
}

export const checkoutApi = (t: TestApp) => ({
  /** `key`: a Idempotency-Key; sem ela, uma nova a cada chamada; `null` não manda o cabeçalho. */
  start: (caller: CheckoutCaller, body: unknown, key?: string | null) => {
    const req = request(t.app.getHttpServer()).post('/v1/checkout');
    if (caller.auth) req.set('authorization', caller.auth);
    if (key !== null) req.set('idempotency-key', key ?? randomUUID());
    return req.send(body as object);
  },
});

/** A tabela de frete de uma loja: o mesmo valor em todas as regiões, para o teste não depender do CEP. */
export async function setShipping(
  prisma: TestApp['prisma'],
  sellerId: string,
  { rateCents = 1500, freeAboveCents = null, handlingDays = 2 }: { rateCents?: number; freeAboveCents?: number | null; handlingDays?: number } = {},
): Promise<void> {
  const rates = { N: rateCents, NE: rateCents, CO: rateCents, SE: rateCents, S: rateCents };
  await prisma.shippingSettings.upsert({
    where: { sellerId },
    create: { sellerId, originZip: '01310100', rates, freeShippingThresholdCents: freeAboveCents, handlingDays },
    update: { rates, freeShippingThresholdCents: freeAboveCents, handlingDays },
  });
}

/** Endereço de entrega da pessoa (CEP de São Paulo, Sudeste, por padrão). */
export async function createAddress(
  prisma: TestApp['prisma'],
  userId: string,
  overrides: Partial<{ zipCode: string; city: string; state: string; recipientName: string; isDefault: boolean }> = {},
): Promise<string> {
  const address = await prisma.address.create({
    data: {
      userId,
      label: 'Casa',
      recipientName: 'Dani Souza',
      zipCode: '01310100',
      street: 'Avenida Paulista',
      number: '1000',
      complement: 'Apto 12',
      district: 'Bela Vista',
      city: 'São Paulo',
      state: 'SP',
      isDefault: true,
      ...overrides,
    },
  });
  return address.id;
}

/** Põe as variantes no carrinho da conta, com o preço de agora como o último que a pessoa viu. */
export async function fillCart(prisma: TestApp['prisma'], userId: string, items: { variantId: string; quantity: number }[]): Promise<void> {
  const cart = await prisma.cart.upsert({ where: { userId }, create: { userId }, update: {} });
  for (const { variantId, quantity } of items) {
    const variant = await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId }, select: { priceCents: true } });
    await prisma.cartItem.create({ data: { cartId: cart.id, variantId, quantity, priceSeenCents: variant.priceCents } });
  }
}

/** Esvazia tudo o que o checkout grava, na ordem das chaves estrangeiras. */
export async function wipeOrders(prisma: TestApp['prisma']): Promise<void> {
  await prisma.payment.deleteMany();
  await prisma.stockReservation.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.sellerOrder.deleteMany();
  await prisma.order.deleteMany();
  await prisma.$executeRaw`ALTER SEQUENCE order_number_seq RESTART WITH 1`;
}

/**
 * Uma fila que só anota: o que foi enfileirado e quem se registrou para trabalhar nela. Para provar o que
 * a expiração manda para a fila sem esperar o pg-boss.
 */
export class RecordingQueue implements JobQueue {
  readonly sent: { queue: string; data: unknown }[] = [];
  readonly workers = new Map<string, { handler: (data: never) => Promise<void>; options?: WorkOptions }>();
  readonly schedules = new Map<string, string>();
  /** Liga para o envio falhar, como a fila fora do ar. */
  failSend = false;

  async send(queue: string, data: object): Promise<string | null> {
    if (this.failSend) throw new Error('fila fora do ar');
    this.sent.push({ queue, data });
    return `job-${this.sent.length}`;
  }

  work<T = unknown>(queue: string, handler: (data: T) => Promise<void>, options?: WorkOptions): void {
    this.workers.set(queue, { handler: handler as (data: never) => Promise<void>, options });
  }

  schedule(queue: string, cron: string): void {
    this.schedules.set(queue, cron);
  }

  isReady(): boolean {
    return true;
  }
}
