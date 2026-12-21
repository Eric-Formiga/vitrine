import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { requestHashOf } from '../src/modules/checkout/domain/idempotency.js';
import { createPerson, startTestApp, type TestApp, type TestPerson } from './support/admin-test-kit.js';
import { cartApi, variantIds } from './support/cart-test-kit.js';
import { checkoutApi, createAddress, FakeCheckoutGateway, fillCart, setShipping, wipeOrders } from './support/checkout-test-kit.js';
import { createCategory, createStore, insertListedProduct, type TestStore } from './support/product-test-kit.js';
import { FakeStorage } from './support/storage-test-kit.js';

const esperar = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('US-051 — Clicar duas vezes nunca cobra duas vezes', () => {
  let t: TestApp;
  const gateway = new FakeCheckoutGateway();
  let checkout: ReturnType<typeof checkoutApi>;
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
    vestidos = await createCategory(t.prisma, 'vestidos');
    ana = await createStore(t, 'Ana', vestidos);
    await setShipping(t.prisma, ana.sellerId, { rateCents: 1590 });
    dani = await createPerson(t.prisma, 'Dani');
    eva = await createPerson(t.prisma, 'Eva');
    daniAddress = await createAddress(t.prisma, dani.id);
    daniOutroEndereco = await createAddress(t.prisma, dani.id, { isDefault: false, city: 'Santos' });
    // O mesmo texto do endereço da Dani: só a pessoa separa os pedidos.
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
    await t.prisma.address.update({ where: { id: daniAddress }, data: { street: 'Avenida Paulista' } });
  });

  const reservedOf = async (variantId: string) => (await t.prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).reserved;
  const keyRows = () => t.prisma.$queryRaw<{ key: string; response: unknown; statusCode: number | null }[]>`
    SELECT key, response, status_code AS "statusCode" FROM idempotency_keys ORDER BY created_at`;
  const comDani = (key: string | null | undefined, addressId = daniAddress) => checkout.start({ auth: dani.auth }, { addressId }, key);

  // Dado: a Dani inicia o pagamento com a chave `abc`
  // Quando: o mesmo pedido chega de novo com a chave `abc` e o mesmo corpo
  // Então: a resposta é a mesma, sem outro pedido, outra reserva nem outra chamada ao Asaas
  // E: mesmo depois de o carrinho esvaziar e o preço mudar (a resposta guardada é a de antes)
  it('AC-162: a mesma chave e o mesmo corpo devolvem a mesma resposta @spec:AC-162 @spec:US-051', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 2 }]);
    const primeira = await comDani('abc');
    expect(primeira.status, JSON.stringify(primeira.body)).toBe(201);

    const repetida = await comDani('abc');
    expect([repetida.status, repetida.body]).toEqual([201, primeira.body]);

    await t.prisma.cartItem.deleteMany();
    await t.prisma.productVariant.update({ where: { id: v.p! }, data: { priceCents: 11000 } });
    const depois = await comDani('abc');
    expect([depois.status, depois.body]).toEqual([201, primeira.body]);

    expect(await t.prisma.order.count()).toBe(1);
    expect(await t.prisma.stockReservation.count()).toBe(1);
    expect(await reservedOf(v.p!)).toBe(2);
    expect(gateway.created).toHaveLength(1);
  });

  // Dado: a chave guardada com o primeiro pedido
  // Então: ela fica 24 horas, com a resposta de sucesso (201) e o hash do corpo
  it('AC-162: a chave guarda o 201 por 24 horas @spec:AC-162', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    const res = await comDani('guardada');
    expect(res.status).toBe(201);
    const [linha] = await t.prisma.$queryRaw<{ horas: number; hash: string; userId: string }[]>`
      SELECT extract(epoch FROM (expires_at - created_at)) / 3600 AS horas, request_hash AS hash, user_id AS "userId"
      FROM idempotency_keys WHERE key = 'guardada'`;
    expect(Math.round(linha!.horas)).toBe(24);
    expect(linha!.hash).toBe(requestHashOf({ addressId: daniAddress }));
    expect(linha!.userId).toBe(dani.id);
    expect(await keyRows()).toEqual([{ key: 'guardada', statusCode: 201, response: { ...res.body } }]);
  });

  // Dado: um pedido iniciado com a chave `abc`
  // Quando: chega a chave `abc` com outro corpo (outro endereço)
  // Então: 422 IDEMPOTENCY_CONFLICT, sem executar nada
  it('AC-162: a mesma chave com outro corpo é 422 IDEMPOTENCY_CONFLICT @spec:AC-162', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    expect((await comDani('abc')).status).toBe(201);

    const outro = await comDani('abc', daniOutroEndereco);

    expect([outro.status, outro.body.code]).toEqual([422, 'IDEMPOTENCY_CONFLICT']);
    expect(await t.prisma.order.count()).toBe(1);
    expect(gateway.created).toHaveLength(1);
  });

  // Dado: um pedido sem a chave, ou com uma chave em formato errado
  // Então: 400 no campo Idempotency-Key, sem pedido, reserva nem chave guardada
  it('AC-162: sem chave, ou com formato errado, é 400 @spec:AC-162', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    for (const key of [null, '', 'tem espaço', 'k'.repeat(256)]) {
      const res = await comDani(key);
      expect([res.status, res.body.errors?.[0]?.field], String(key)).toEqual([400, 'Idempotency-Key']);
    }
    expect(await t.prisma.order.count()).toBe(0);
    expect(await reservedOf(v.p!)).toBe(0);
    expect(await keyRows()).toEqual([]);
    expect(gateway.created).toHaveLength(0);
  });

  // Dado: a Dani e a Eva usam a mesma chave
  // Então: a chave é de cada pessoa: cada uma tem o seu pedido e a Eva nunca recebe a resposta da Dani
  it('AC-162: a chave é de cada pessoa @spec:AC-162', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    await fillCart(t.prisma, eva.id, [{ variantId: v.p!, quantity: 1 }]);
    const daDani = await comDani('mesma');
    const daEva = await checkout.start({ auth: eva.auth }, { addressId: evaAddress }, 'mesma');

    expect([daDani.status, daEva.status]).toEqual([201, 201]);
    expect(daEva.body.orderId).not.toBe(daDani.body.orderId);
    expect(await t.prisma.order.count()).toBe(2);
    expect((await keyRows()).map((r) => r.key)).toEqual(['mesma', 'mesma']);
    // O endereço da Dani não é da Eva: a mesma chave não empresta o corpo nem a resposta.
    const cruzado = await checkout.start({ auth: eva.auth }, { addressId: daniAddress }, 'mesma');
    expect([cruzado.status, cruzado.body.code]).toEqual([422, 'IDEMPOTENCY_CONFLICT']);
  });

  // Dado: uma chave de mais de 24 horas
  // Quando: a mesma chave chega com outro corpo
  // Então: vale como chave nova (sem conflito), e a linha vencida some
  it('AC-162: depois de 24 horas a chave vale como nova @spec:AC-162', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    expect((await comDani('velha')).status).toBe(201);
    await t.prisma.$executeRaw`UPDATE idempotency_keys SET expires_at = now() - interval '1 minute' WHERE key = 'velha'`;

    const nova = await comDani('velha', daniOutroEndereco);

    expect(nova.status, JSON.stringify(nova.body)).toBe(201);
    expect(await t.prisma.order.count()).toBe(2);
    expect(await keyRows()).toHaveLength(1);
  });

  // Dado: recusas (carrinho vazio, preço mudado, sem estoque) e uma falha do Asaas
  // Quando: a Dani corrige e repete com a mesma chave
  // Então: a recusa não ficou guardada: a chave tenta de novo e passa (ASM-053)
  it('AC-162: a recusa não guarda a chave (ASM-053) @spec:AC-162', async () => {
    const vazio = await comDani('de-novo');
    expect([vazio.status, vazio.body.code]).toEqual([422, 'CART_EMPTY']);
    expect(await keyRows()).toEqual([]);

    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    await t.prisma.productVariant.update({ where: { id: v.p! }, data: { priceCents: 11000 } });
    const preco = await comDani('de-novo');
    expect([preco.status, preco.body.code]).toEqual([409, 'PRICE_CHANGED']);
    expect(await keyRows()).toEqual([]);

    await cartApi(t).get({ auth: dani.auth });
    await t.prisma.productVariant.update({ where: { id: v.p! }, data: { stock: 0 } });
    const estoque = await comDani('de-novo');
    expect([estoque.status, estoque.body.code]).toEqual([409, 'OUT_OF_STOCK']);
    expect(await keyRows()).toEqual([]);

    await t.prisma.productVariant.update({ where: { id: v.p! }, data: { stock: 10 } });
    const certo = await comDani('de-novo');
    expect(certo.status, JSON.stringify(certo.body)).toBe(201);
    expect(await keyRows()).toHaveLength(1);

    gateway.onCreate = () => Promise.reject(new Error('Asaas caiu'));
    await t.prisma.cartItem.deleteMany();
    await fillCart(t.prisma, dani.id, [{ variantId: v.m!, quantity: 1 }]);
    const falha = await comDani('falhou');
    expect([falha.status, falha.body.code]).toEqual([502, 'PAYMENT_PROVIDER_UNAVAILABLE']);
    expect((await keyRows()).map((r) => r.key)).toEqual(['de-novo']);
  });

  // Dado: duas requisições com a mesma chave e o mesmo corpo ao mesmo tempo, com a primeira presa no Asaas
  // Quando: a segunda chega enquanto a primeira ainda trabalha
  // Então: a segunda espera (não cria outro pedido nem chama o Asaas) e recebe a mesma resposta
  it('AC-162: a repetição em andamento espera a primeira e recebe a mesma resposta @spec:AC-162', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    let soltar!: () => void;
    const porta = new Promise<void>((resolve) => (soltar = resolve));
    let chegou!: () => void;
    const dentro = new Promise<void>((resolve) => (chegou = resolve));
    gateway.onCreate = async () => {
      chegou();
      await porta;
    };

    const primeira = comDani('corrida').then((res) => res);
    await dentro;
    let segundaTerminou = false;
    const segunda = comDani('corrida').then((res) => {
      segundaTerminou = true;
      return res;
    });
    await esperar(600);
    expect(segundaTerminou).toBe(false);
    soltar();
    const [a, b] = await Promise.all([primeira, segunda]);

    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.body).toEqual(a.body);
    expect(await t.prisma.order.count()).toBe(1);
    expect(await reservedOf(v.p!)).toBe(1);
    expect(gateway.created).toHaveLength(1);
  });

  // Dado: seis requisições iguais (mesma chave e corpo) disparadas juntas
  // Então: um pedido só, uma reserva só, uma chamada ao Asaas, e todas recebem a mesma resposta
  it('AC-162: seis requisições iguais ao mesmo tempo criam um pedido só @spec:AC-162', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 2 }]);
    const respostas = await Promise.all(Array.from({ length: 6 }, () => comDani('rajada')));

    expect(respostas.map((r) => r.status)).toEqual([201, 201, 201, 201, 201, 201]);
    expect(new Set(respostas.map((r) => JSON.stringify(r.body))).size).toBe(1);
    expect(await t.prisma.order.count()).toBe(1);
    expect(await reservedOf(v.p!)).toBe(2);
    expect(gateway.created).toHaveLength(1);
  });

  // Dado: uma chave em andamento que ninguém mais está processando (o servidor caiu no meio)
  // Quando: a Dani repete a chave
  // Então: depois de 2 minutos a chave é retomada e o pedido sai; com a chave recente, a repetição espera
  it('AC-162: chave abandonada é retomada; chave recente espera a de quem a tem @spec:AC-162', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    const hash = requestHashOf({ addressId: daniAddress });
    await t.prisma.$executeRaw`
      INSERT INTO idempotency_keys (user_id, key, request_hash, expires_at, created_at)
      VALUES (${dani.id}::uuid, 'caiu', ${hash}, now() + interval '24 hours', now() - interval '3 minutes')`;
    const retomada = await comDani('caiu');
    expect(retomada.status, JSON.stringify(retomada.body)).toBe(201);
    expect(await t.prisma.order.count()).toBe(1);

    // Recente: a repetição espera e, quando a chave é solta, segue e faz o pedido.
    await t.prisma.$executeRaw`
      INSERT INTO idempotency_keys (user_id, key, request_hash, expires_at) VALUES (${dani.id}::uuid, 'fresca', ${hash}, now() + interval '24 hours')`;
    let terminou = false;
    const espera = comDani('fresca', daniAddress).then((res) => {
      terminou = true;
      return res;
    });
    await esperar(500);
    expect(terminou).toBe(false);
    await t.prisma.$executeRaw`DELETE FROM idempotency_keys WHERE key = 'fresca'`;
    const aposSoltar = await espera;
    expect(aposSoltar.status, JSON.stringify(aposSoltar.body)).toBe(201);
  });

  // Dado: uma chave em andamento que termina com a resposta guardada enquanto a repetição espera
  // Então: a repetição devolve essa resposta
  it('AC-162: a repetição que espera recebe a resposta guardada ao terminar @spec:AC-162', async () => {
    const hash = requestHashOf({ addressId: daniAddress });
    await t.prisma.$executeRaw`
      INSERT INTO idempotency_keys (user_id, key, request_hash, expires_at) VALUES (${dani.id}::uuid, 'quase', ${hash}, now() + interval '24 hours')`;
    const guardada = { orderId: randomUUID(), number: 'VT-000099', checkoutUrl: 'https://sandbox.asaas.com/x', expiresAt: '2026-12-20T12:00:00.000Z' };
    const espera = comDani('quase');
    await esperar(400);
    await t.prisma.$executeRaw`UPDATE idempotency_keys SET response = ${JSON.stringify(guardada)}::jsonb, status_code = 201 WHERE key = 'quase'`;

    const res = await espera;

    expect([res.status, res.body]).toEqual([201, guardada]);
    expect(await t.prisma.order.count()).toBe(0);
  });

  // Dado: um pedido aguardando o pagamento, dentro dos 15 minutos
  // Quando: a Dani inicia o pagamento de novo, com outra chave, o mesmo carrinho e o mesmo endereço
  // Então: a resposta é o mesmo pedido e o mesmo endereço de pagamento, sem reservar de novo nem chamar o Asaas
  it('AC-163: pedido pendente igual é reaproveitado @spec:AC-163 @spec:US-051', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 2 }, { variantId: v.m!, quantity: 1 }]);
    const primeiro = await comDani('chave-1');
    const segundo = await comDani('chave-2');

    expect(segundo.status, JSON.stringify(segundo.body)).toBe(201);
    expect(segundo.body).toEqual(primeiro.body);
    expect(await t.prisma.order.count()).toBe(1);
    expect(await t.prisma.stockReservation.count()).toBe(2);
    expect(await reservedOf(v.p!)).toBe(2);
    expect(await reservedOf(v.m!)).toBe(1);
    expect(gateway.created).toHaveLength(1);
    // A segunda chave também guarda essa resposta: repetir a segunda devolve a mesma.
    expect((await comDani('chave-2')).body).toEqual(primeiro.body);
    expect((await keyRows()).map((r) => r.key)).toEqual(['chave-1', 'chave-2']);
  });

  // Dado: um pedido pendente com a última unidade reservada pela própria Dani
  // Quando: ela clica em pagar de novo
  // Então: recebe o mesmo pedido (e não OUT_OF_STOCK por causa da própria reserva)
  it('AC-163: a reserva da própria pessoa não a barra no segundo clique @spec:AC-163', async () => {
    await t.prisma.productVariant.update({ where: { id: v.p! }, data: { stock: 1 } });
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    const primeiro = await comDani('c1');
    const segundo = await comDani('c2');
    expect([primeiro.status, segundo.status]).toEqual([201, 201]);
    expect(segundo.body).toEqual(primeiro.body);
    expect(await reservedOf(v.p!)).toBe(1);
  });

  // Dado: um pedido pendente
  // Quando: a Dani muda a quantidade, troca um item ou escolhe outro endereço, ou o endereço é editado
  // Então: nasce outro pedido
  it('AC-163: carrinho ou endereço diferentes criam outro pedido @spec:AC-163', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    const primeiro = await comDani('a');
    expect(primeiro.status).toBe(201);

    await t.prisma.cartItem.updateMany({ data: { quantity: 2 } });
    const quantidade = await comDani('b');
    expect(quantidade.body.orderId).not.toBe(primeiro.body.orderId);

    const outroEndereco = await comDani('c', daniOutroEndereco);
    expect(outroEndereco.body.orderId).not.toBe(quantidade.body.orderId);

    await t.prisma.address.update({ where: { id: daniAddress }, data: { street: 'Rua Nova' } });
    const editado = await comDani('d');
    expect(editado.body.orderId).not.toBe(quantidade.body.orderId);

    await t.prisma.cartItem.deleteMany();
    await fillCart(t.prisma, dani.id, [{ variantId: v.m!, quantity: 1 }]);
    const outroItem = await comDani('e');
    expect(outroItem.status, JSON.stringify(outroItem.body)).toBe(201);
    expect(new Set([primeiro, quantidade, outroEndereco, editado, outroItem].map((r) => r.body.orderId)).size).toBe(5);
    expect(await t.prisma.order.count()).toBe(5);
  });

  // Dado: um pedido pendente e o preço do item mudou depois
  // Quando: a Dani clica em pagar de novo, antes e depois de ver o carrinho com o preço novo
  // Então: primeiro o aviso PRICE_CHANGED; depois, um pedido novo, no preço novo (nunca o antigo)
  it('AC-163: preço mudado não reaproveita o pedido de preço antigo @spec:AC-163', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    const antigo = await comDani('p1');
    await t.prisma.productVariant.update({ where: { id: v.p! }, data: { priceCents: 8000 } });

    const aviso = await comDani('p2');
    expect([aviso.status, aviso.body.code]).toEqual([409, 'PRICE_CHANGED']);
    await cartApi(t).get({ auth: dani.auth });
    const novo = await comDani('p2');

    expect(novo.status, JSON.stringify(novo.body)).toBe(201);
    expect(novo.body.orderId).not.toBe(antigo.body.orderId);
    const pedido = await t.prisma.order.findUniqueOrThrow({ where: { id: novo.body.orderId } });
    expect(pedido.itemsTotalCents).toBe(8000);
  });

  // Dado: um pedido pendente com a reserva vencida (o job ainda não rodou), pago, que falhou ou expirado
  // Quando: a Dani inicia o pagamento com o mesmo carrinho e endereço
  // Então: nenhum deles é reaproveitado: nasce outro pedido
  it('AC-163: só o pedido aguardando pagamento e dentro do prazo é reaproveitado @spec:AC-163', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    const primeiro = await comDani('s0');
    const ids = new Set([primeiro.body.orderId as string]);

    await t.prisma.$executeRaw`UPDATE orders SET reservation_expires_at = now() - interval '1 minute'`;
    const vencido = await comDani('s1');
    expect(ids.has(vencido.body.orderId)).toBe(false);
    ids.add(vencido.body.orderId);
    await t.prisma.$executeRaw`UPDATE orders SET reservation_expires_at = now() + interval '10 minutes' WHERE id = ${primeiro.body.orderId}::uuid`;
    await t.prisma.$executeRaw`UPDATE orders SET reservation_expires_at = now() - interval '1 minute' WHERE id = ${vencido.body.orderId}::uuid`;

    for (const status of ['PAID', 'PAYMENT_FAILED', 'EXPIRED', 'CANCELED'] as const) {
      await t.prisma.order.update({ where: { id: primeiro.body.orderId }, data: { status } });
      const novo = await comDani(`s-${status}`);
      expect(novo.status, status).toBe(201);
      expect(ids.has(novo.body.orderId), status).toBe(false);
      ids.add(novo.body.orderId);
      await t.prisma.$executeRaw`UPDATE orders SET status = 'EXPIRED', reservation_expires_at = now() - interval '1 minute' WHERE id = ${novo.body.orderId}::uuid`;
    }
  });

  // Dado: um pedido pendente que ainda não tem a página de pagamento (outra requisição no meio da criação)
  // Quando: a Dani inicia o pagamento de novo
  // Então: não há link para devolver: nasce outro pedido, em vez de uma resposta sem página
  it('AC-163: pedido sem página de pagamento ainda não é reaproveitado @spec:AC-163', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    const primeiro = await comDani('x1');
    await t.prisma.payment.deleteMany();

    const segundo = await comDani('x2');

    expect(segundo.status, JSON.stringify(segundo.body)).toBe(201);
    expect(segundo.body.orderId).not.toBe(primeiro.body.orderId);
  });

  // Dado: três pedidos pendentes da Dani com a mesma impressão (duas requisições concorrentes com chaves
  //        diferentes podem gerar isso): o mais velho, o do meio (os dois com página de pagamento) e o mais novo, sem página
  // Quando: ela inicia o pagamento de novo
  // Então: recebe o mais novo dos que têm página de pagamento (o do meio)
  it('AC-163: com vários pendentes iguais, o mais novo que tem página de pagamento @spec:AC-163', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    const velho = await comDani('o1');
    await t.prisma.cartItem.updateMany({ data: { quantity: 2 } });
    const meio = await comDani('o2');
    await t.prisma.cartItem.updateMany({ data: { quantity: 3 } });
    const novo = await comDani('o3');
    const impressao = (await t.prisma.order.findUniqueOrThrow({ where: { id: velho.body.orderId } })).fingerprint;
    await t.prisma.order.updateMany({ where: { id: { in: [meio.body.orderId, novo.body.orderId] } }, data: { fingerprint: impressao } });
    await t.prisma.payment.delete({ where: { orderId: novo.body.orderId } });
    // Cada pedido novo expira o pendente anterior (T-047); aqui os três voltam a pendentes, como ficariam
    // se as três requisições tivessem corrido juntas.
    await t.prisma.order.updateMany({ data: { status: 'PENDING_PAYMENT' } });
    await t.prisma.cartItem.updateMany({ data: { quantity: 1 } });

    const outraVez = await comDani('o4');

    expect(outraVez.status, JSON.stringify(outraVez.body)).toBe(201);
    expect(outraVez.body.orderId).toBe(meio.body.orderId);
    expect(await t.prisma.order.count()).toBe(3);
  });

  // Dado: o pedido pendente da Dani e a Eva com o mesmo carrinho e o mesmo texto de endereço
  // Quando: a Eva inicia o pagamento
  // Então: ela nunca recebe o pedido nem o link da Dani: nasce o dela
  it('AC-163: o pedido pendente de outra pessoa nunca é reaproveitado @spec:AC-163', async () => {
    await fillCart(t.prisma, dani.id, [{ variantId: v.p!, quantity: 1 }]);
    await fillCart(t.prisma, eva.id, [{ variantId: v.p!, quantity: 1 }]);
    const daDani = await comDani('d1');
    const daEva = await checkout.start({ auth: eva.auth }, { addressId: evaAddress }, 'e1');

    expect(daEva.status).toBe(201);
    expect(daEva.body.orderId).not.toBe(daDani.body.orderId);
    expect(daEva.body.checkoutUrl).not.toBe(daDani.body.checkoutUrl);
    expect(await t.prisma.order.count({ where: { userId: eva.id } })).toBe(1);
  });
});
