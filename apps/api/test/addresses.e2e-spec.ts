import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createPerson, startTestApp, type TestApp, type TestPerson } from './support/admin-test-kit.js';

interface Addr {
  id: string;
  label: string;
  recipientName: string;
  zipCode: string;
  street: string;
  number: string;
  complement: string | null;
  district: string;
  city: string;
  state: string;
  isDefault: boolean;
  createdAt: string;
}

const CAMPOS = ['complement', 'createdAt', 'city', 'district', 'id', 'isDefault', 'label', 'number', 'recipientName', 'state', 'street', 'zipCode'].toSorted();
const pausa = (ms = 4) => new Promise((resolve) => setTimeout(resolve, ms));

describe('US-048 — O comprador guarda os endereços na conta', () => {
  let t: TestApp;
  let ana: TestPerson;
  let bia: TestPerson;

  const http = () => request(t.app.getHttpServer());
  const valido = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    label: 'Casa',
    recipientName: 'Ana Souza',
    zipCode: '01310100',
    street: 'Avenida Paulista',
    number: '1578',
    district: 'Bela Vista',
    city: 'São Paulo',
    state: 'SP',
    ...extra,
  });
  const criar = (pessoa: TestPerson, body: Record<string, unknown> = valido()) => http().post('/v1/me/addresses').set('authorization', pessoa.auth).send(body);
  /** Cria e devolve o endereço, com uma pausa para as datas de criação serem diferentes. */
  const novo = async (pessoa: TestPerson, extra: Record<string, unknown> = {}): Promise<Addr> => {
    await pausa();
    const res = await criar(pessoa, valido(extra));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Addr;
  };
  const lista = async (pessoa: TestPerson): Promise<Addr[]> => {
    const res = await http().get('/v1/me/addresses').set('authorization', pessoa.auth);
    expect(res.status).toBe(200);
    return res.body as Addr[];
  };
  const editar = (pessoa: TestPerson, id: string, body: Record<string, unknown>) =>
    http().patch(`/v1/me/addresses/${id}`).set('authorization', pessoa.auth).send(body);
  const apagar = (pessoa: TestPerson, id: string) => http().delete(`/v1/me/addresses/${id}`).set('authorization', pessoa.auth);
  const ver = (pessoa: TestPerson, id: string) => http().get(`/v1/me/addresses/${id}`).set('authorization', pessoa.auth);
  const principais = (enderecos: Addr[]) => enderecos.filter((e) => e.isDefault).map((e) => e.id);

  beforeAll(async () => {
    t = await startTestApp();
    ana = await createPerson(t.prisma, 'Ana');
    bia = await createPerson(t.prisma, 'Bia');
  });

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    await t.prisma.address.deleteMany();
  });

  // Dado: uma pessoa logada sem endereços
  // Quando: ela cria um endereço, cria um segundo, marca o segundo como principal e edita o primeiro
  // Então: o primeiro criado nasce principal; marcar o segundo desmarca o primeiro; a lista vem com o principal na frente
  it('AC-151: o primeiro nasce principal; marcar o segundo desmarca o primeiro; a lista traz o principal na frente @spec:AC-151 @spec:US-048', async () => {
    expect(await lista(ana)).toEqual([]);

    const primeiro = await novo(ana, { label: 'Casa' });
    const segundo = await novo(ana, { label: 'Trabalho', street: 'Rua Augusta', number: 'S/N', complement: 'Sala 4', state: 'rj', zipCode: '20040-020' });

    expect(primeiro.isDefault).toBe(true);
    expect(segundo.isDefault).toBe(false);
    expect(Object.keys(primeiro).toSorted()).toEqual(CAMPOS);
    expect(primeiro).toMatchObject({ label: 'Casa', recipientName: 'Ana Souza', zipCode: '01310100', street: 'Avenida Paulista', number: '1578', complement: null, district: 'Bela Vista', city: 'São Paulo', state: 'SP' });
    expect(new Date(primeiro.createdAt).toISOString()).toBe(primeiro.createdAt);
    // O CEP com traço sai sem traço, e a UF em minúsculas sai em maiúsculas.
    expect(segundo).toMatchObject({ zipCode: '20040020', state: 'RJ', complement: 'Sala 4', number: 'S/N' });
    expect((await lista(ana)).map((e) => e.id)).toEqual([primeiro.id, segundo.id]);

    const marcado = await editar(ana, segundo.id, { isDefault: true });
    expect(marcado.status).toBe(200);
    expect(marcado.body).toMatchObject({ id: segundo.id, isDefault: true });
    const depoisDeMarcar = await lista(ana);
    expect(depoisDeMarcar.map((e) => [e.id, e.isDefault])).toEqual([[segundo.id, true], [primeiro.id, false]]);

    const editado = await editar(ana, primeiro.id, { label: 'Casa da praia', number: '10', complement: 'Bloco B', city: 'Santos' });
    expect(editado.status).toBe(200);
    expect(editado.body).toMatchObject({ id: primeiro.id, label: 'Casa da praia', number: '10', complement: 'Bloco B', city: 'Santos', isDefault: false });
    // O que não veio não muda, e editar não troca o principal.
    expect(editado.body).toMatchObject({ street: 'Avenida Paulista', zipCode: '01310100', state: 'SP' });
    expect(principais(await lista(ana))).toEqual([segundo.id]);
  });

  it('AC-151: criar já como principal desmarca o de antes; os outros ficam do mais novo para o mais antigo @spec:AC-151', async () => {
    const a = await novo(ana, { label: 'A' });
    const b = await novo(ana, { label: 'B' });
    const c = await novo(ana, { label: 'C' });
    const d = await novo(ana, { label: 'D', isDefault: true });

    const depois = await lista(ana);

    expect(depois.map((e) => e.label)).toEqual(['D', 'C', 'B', 'A']);
    expect(principais(depois)).toEqual([d.id]);
    expect([a.id, b.id, c.id].every((id) => depois.find((e) => e.id === id)?.isDefault === false)).toBe(true);
  });

  it('AC-151: isDefault false no que já é o principal não muda nada: a pessoa sempre tem um principal @spec:AC-151', async () => {
    const a = await novo(ana);
    await novo(ana);

    const res = await editar(ana, a.id, { isDefault: false, label: 'Nova' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: a.id, label: 'Nova', isDefault: true });
    expect(principais(await lista(ana))).toEqual([a.id]);
  });

  it('AC-151: isDefault false num endereço que não é o principal também não muda nada @spec:AC-151', async () => {
    const a = await novo(ana);
    const b = await novo(ana);

    const res = await editar(ana, b.id, { isDefault: false });

    expect(res.status).toBe(200);
    expect(res.body.isDefault).toBe(false);
    expect(principais(await lista(ana))).toEqual([a.id]);
  });

  it('AC-151: o complemento vazio ou nulo apaga, e as pontas dos textos são aparadas @spec:AC-151', async () => {
    const a = await novo(ana, { complement: 'Apto 12', label: '  Casa  ', street: '  Rua A ' });
    expect(a).toMatchObject({ complement: 'Apto 12', label: 'Casa', street: 'Rua A' });

    expect((await editar(ana, a.id, { complement: '' })).body.complement).toBeNull();
    expect((await editar(ana, a.id, { complement: 'Casa 2' })).body.complement).toBe('Casa 2');
    expect((await editar(ana, a.id, { complement: null })).body.complement).toBeNull();
    // Sem o campo, o complemento fica como está.
    await editar(ana, a.id, { complement: 'Fundos' });
    expect((await editar(ana, a.id, { number: '9' })).body.complement).toBe('Fundos');
  });

  // E: CEP fora de 8 dígitos, UF que não existe, número vazio ou mais de 10 endereços respondem 400 ou 422 com o campo
  it.each([
    ['zipCode', '1234567'],
    ['zipCode', '123456789'],
    ['zipCode', 'abcdefgh'],
    ['zipCode', '0131-0100'],
    ['zipCode', ''],
    ['zipCode', 1310100],
    ['state', 'XX'],
    ['state', 'S'],
    ['state', 'SPP'],
    ['state', ''],
    ['state', 'BR'],
    ['number', ''],
    ['number', '   '],
    ['number', 'x'.repeat(21)],
    ['label', ''],
    ['recipientName', ' '],
    ['street', ''],
    ['district', ''],
    ['city', ''],
    ['complement', 'x'.repeat(61)],
    ['label', 'x'.repeat(41)],
    ['street', 'x'.repeat(121)],
    ['isDefault', 'true'],
    ['label', 'Ca\u0000sa'],
    ['street', 'Rua\u0007A'],
    ['number', '1\n2'],
    ['complement', 'a\u007fb'],
    ['city', '\u0000'],
  ])('AC-151: %s inválido (%j) é 400 com o campo @spec:AC-151', async (campo, valor) => {
    const res = await criar(ana, valido({ [campo]: valor }));

    expect([res.status, res.body.code, res.body.errors?.map((e: { field: string }) => e.field)], JSON.stringify(valor)).toEqual([400, 'VALIDATION_FAILED', [campo]]);
    expect(await t.prisma.address.count()).toBe(0);
  });

  it('AC-151: campo obrigatório que falta é 400 com o nome do campo, e campo desconhecido também @spec:AC-151', async () => {
    for (const campo of ['label', 'recipientName', 'zipCode', 'street', 'number', 'district', 'city', 'state']) {
      const semCampo = valido();
      delete semCampo[campo];
      const res = await criar(ana, semCampo);
      expect([res.status, res.body.errors?.map((e: { field: string }) => e.field)], campo).toEqual([400, [campo]]);
    }
    const extra = await criar(ana, valido({ userId: bia.id }));
    expect([extra.status, extra.body.code]).toEqual([400, 'VALIDATION_FAILED']);
    const vazio = await criar(ana, {});
    expect(vazio.body.errors.map((e: { field: string }) => e.field).toSorted()).toEqual(['city', 'district', 'label', 'number', 'recipientName', 'state', 'street', 'zipCode']);
  });

  it('AC-151: a edição também confere os campos, e um corpo vazio é 400 @spec:AC-151', async () => {
    const a = await novo(ana);

    for (const [campo, valor] of [['zipCode', '123'], ['state', 'ZZ'], ['number', ''], ['label', ''], ['isDefault', 'sim'], ['street', 'Rua\u0000']] as const) {
      const res = await editar(ana, a.id, { [campo]: valor });
      expect([res.status, res.body.errors?.map((e: { field: string }) => e.field)], campo).toEqual([400, [campo]]);
    }
    const vazio = await editar(ana, a.id, {});
    expect([vazio.status, vazio.body.code]).toEqual([400, 'VALIDATION_FAILED']);
    expect((await editar(ana, a.id, { userId: bia.id })).status).toBe(400);
    expect(await ver(ana, a.id).then((r) => r.body)).toEqual(a);
  });

  it('AC-151: no máximo 10 endereços por pessoa: o 11º é 422 ADDRESS_LIMIT, e o limite é de cada pessoa @spec:AC-151', async () => {
    for (let n = 1; n <= 10; n++) await novo(ana, { label: `Endereço ${n}` });

    const onze = await criar(ana);
    const daBia = await criar(bia);

    expect([onze.status, onze.body.code, onze.body.limit]).toEqual([422, 'ADDRESS_LIMIT', 10]);
    expect(await t.prisma.address.count({ where: { userId: ana.id } })).toBe(10);
    expect(daBia.status).toBe(201);
    // Apagando um, abre vaga.
    const [primeiro] = await lista(ana);
    await apagar(ana, primeiro!.id);
    expect((await criar(ana)).status).toBe(201);
    expect((await criar(ana)).status).toBe(422);
  });

  it('AC-151: dois cadastros ao mesmo tempo não passam do limite, e as trocas de principal não deixam dois @spec:AC-151', async () => {
    for (let n = 1; n <= 8; n++) await novo(ana, { label: `Endereço ${n}` });

    const juntos = await Promise.all(Array.from({ length: 5 }, () => criar(ana)));

    expect(juntos.map((r) => r.status).toSorted()).toEqual([201, 201, 422, 422, 422]);
    const todos = await lista(ana);
    expect(todos).toHaveLength(10);
    expect(principais(todos)).toHaveLength(1);

    // Três pedidos ao mesmo tempo para virar o principal: no fim, um só.
    const trocas = await Promise.all(todos.slice(-3).map((e) => editar(ana, e.id, { isDefault: true })));
    expect(trocas.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(principais(await lista(ana))).toHaveLength(1);
    // E o mesmo com cadastros já como principal.
    const novos = await Promise.all([apagar(ana, todos[0]!.id), apagar(ana, todos[1]!.id)]);
    expect(novos.map((r) => r.status)).toEqual([204, 204]);
    const quatro = await Promise.all(Array.from({ length: 4 }, () => criar(ana, valido({ isDefault: true }))));
    expect(quatro.map((r) => r.status).toSorted()).toEqual([201, 201, 422, 422]);
    expect(principais(await lista(ana))).toHaveLength(1);
  });

  it('o banco também garante: um principal por pessoa e CEP e UF no formato @spec:AC-151', async () => {
    const data = { userId: ana.id, label: 'x', recipientName: 'x', zipCode: '01310100', street: 'x', number: '1', district: 'x', city: 'x', state: 'SP' };
    await t.prisma.address.create({ data: { ...data, isDefault: true } });

    await expect(t.prisma.address.create({ data: { ...data, isDefault: true } })).rejects.toThrow();
    // Dois sem ser principal, e um principal de outra pessoa, podem.
    await t.prisma.address.create({ data });
    await t.prisma.address.create({ data });
    await t.prisma.address.create({ data: { ...data, userId: bia.id, isDefault: true } });
    await expect(t.prisma.address.create({ data: { ...data, zipCode: '1310100' } })).rejects.toThrow();
    await expect(t.prisma.address.create({ data: { ...data, state: 'sp' } })).rejects.toThrow();
  });

  // Dado: duas pessoas com endereços
  // Quando: uma tenta ler, editar ou apagar o endereço da outra, e depois apaga o próprio principal
  // Então: o endereço da outra responde 404 (ADDRESS_NOT_FOUND)
  it('AC-152: o endereço de outra pessoa responde 404 ADDRESS_NOT_FOUND ao ler, editar e apagar, e nada muda @spec:AC-152 @spec:US-048', async () => {
    const daAna = await novo(ana, { label: 'Da Ana' });
    await novo(bia, { label: 'Da Bia' });

    const respostas = [await ver(bia, daAna.id), await editar(bia, daAna.id, { label: 'Invadido', isDefault: true }), await apagar(bia, daAna.id)];

    for (const res of respostas) expect([res.status, res.body.code]).toEqual([404, 'ADDRESS_NOT_FOUND']);
    // A lista da Bia não tem o da Ana, e o da Ana continua igual.
    expect((await lista(bia)).map((e) => e.label)).toEqual(['Da Bia']);
    expect(await ver(ana, daAna.id).then((r) => r.body)).toEqual(daAna);
    // Id que não existe, ou que nem é um id: 404 também.
    expect((await ver(ana, '00000000-0000-7000-8000-000000000000')).body.code).toBe('ADDRESS_NOT_FOUND');
    expect((await ver(ana, 'nao-e-um-id')).status).toBe(404);
  });

  it('AC-152: editar o endereço da outra pessoa não troca o principal dela @spec:AC-152', async () => {
    const a1 = await novo(ana);
    const a2 = await novo(ana);
    await novo(bia);

    await editar(bia, a2.id, { isDefault: true });
    await apagar(bia, a1.id);

    expect(principais(await lista(ana))).toEqual([a1.id]);
    expect(await lista(ana)).toHaveLength(2);
    expect(principais(await lista(bia))).toHaveLength(1);
  });

  // E: apagar o principal promove o mais recente dos que sobraram
  it('AC-152: apagar o principal promove o mais recente dos que sobraram @spec:AC-152', async () => {
    const velho = await novo(ana, { label: 'Velho' });
    const meio = await novo(ana, { label: 'Meio' });
    const novoE = await novo(ana, { label: 'Novo' });

    expect((await apagar(ana, velho.id)).status).toBe(204);
    expect((await lista(ana)).map((e) => [e.label, e.isDefault])).toEqual([['Novo', true], ['Meio', false]]);

    // Apagar quem não é o principal não troca o principal.
    expect((await apagar(ana, meio.id)).status).toBe(204);
    expect((await lista(ana)).map((e) => [e.label, e.isDefault])).toEqual([['Novo', true]]);

    expect((await apagar(ana, novoE.id)).status).toBe(204);
    expect(await lista(ana)).toEqual([]);
    expect((await apagar(ana, novoE.id)).body.code).toBe('ADDRESS_NOT_FOUND');
  });

  it('AC-152: apagar um endereço que não é o principal não troca o principal, mesmo havendo um mais recente @spec:AC-152', async () => {
    const a = await novo(ana, { label: 'A' });
    const b = await novo(ana, { label: 'B' });
    await novo(ana, { label: 'C' });

    expect((await apagar(ana, b.id)).status).toBe(204);

    const depois = await lista(ana);
    expect(depois.map((e) => [e.label, e.isDefault])).toEqual([['A', true], ['C', false]]);
    expect(principais(depois)).toEqual([a.id]);
  });

  it('AC-152: o principal apagado, com vários, passa para o mais recente e só para ele @spec:AC-152', async () => {
    const a = await novo(ana, { label: 'A' });
    await novo(ana, { label: 'B' });
    await novo(ana, { label: 'C' });
    const d = await novo(ana, { label: 'D' });
    // O principal é o mais antigo (A); trocar para o B e apagar o B: o mais recente (D) é quem assume.
    const [, b] = await lista(ana).then((todos) => todos.toSorted((x, y) => x.label.localeCompare(y.label)));
    await editar(ana, b!.id, { isDefault: true });

    await apagar(ana, b!.id);

    const depois = await lista(ana);
    expect(principais(depois)).toEqual([d.id]);
    expect(depois.map((e) => e.label)).toEqual(['D', 'C', 'A']);
    expect(depois.find((e) => e.id === a.id)?.isDefault).toBe(false);
  });

  it('todas as rotas pedem login @spec:AC-151', async () => {
    const a = await novo(ana);
    const rotas = [
      () => http().get('/v1/me/addresses'),
      () => http().post('/v1/me/addresses').send(valido()),
      () => http().get(`/v1/me/addresses/${a.id}`),
      () => http().patch(`/v1/me/addresses/${a.id}`).send({ label: 'x' }),
      () => http().delete(`/v1/me/addresses/${a.id}`),
    ];

    for (const rota of rotas) expect((await rota()).status).toBe(401);
    expect(await ver(ana, a.id).then((r) => r.body)).toEqual(a);
  });
});
