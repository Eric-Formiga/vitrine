import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Env } from '../../../shared/config/env.js';
import { mailerFor } from '../notifications.module.js';
import { ConsoleMailer, maskEmail } from './console.mailer.js';
import { ResendMailer } from './resend.mailer.js';

const email = { to: 'ana@exemplo.com', subject: 'Pedido VT-000001 confirmado', html: '<p>oi</p>', text: 'oi', idempotencyKey: 'abc123' };
const env = (extra: Partial<Env> = {}) => ({ EMAIL_FROM: 'Vitrine <pedidos@exemplo.com>', ...extra }) as Env;

describe('envio de e-mail', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('AC-180: sem a chave do Resend, os e-mails vão para o log; com ela, para o Resend @spec:AC-180', () => {
    expect(mailerFor(env())).toBeInstanceOf(ConsoleMailer);
    expect(mailerFor(env({ RESEND_API_KEY: 're_teste' }))).toBeInstanceOf(ResendMailer);
    expect(maskEmail('ana@exemplo.com')).toBe('a***@exemplo.com');
  });

  it('AC-179: o Resend recebe remetente, texto e HTML, e uma recusa lança para a fila tentar de novo @spec:AC-179', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 200 })).mockResolvedValueOnce(new Response('{}', { status: 429 }));
    vi.stubGlobal('fetch', fetchMock);
    const mailer = new ResendMailer(env({ RESEND_API_KEY: 're_teste' }));

    await mailer.send(email);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers.authorization).toBe('Bearer re_teste');
    expect(init.headers['idempotency-key']).toBe('abc123');
    expect(JSON.parse(init.body)).toEqual({ from: 'Vitrine <pedidos@exemplo.com>', to: ['ana@exemplo.com'], subject: email.subject, html: '<p>oi</p>', text: 'oi' });

    await expect(mailer.send(email)).rejects.toThrow('429');
  });
});
