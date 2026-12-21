import { Inject, Injectable } from '@nestjs/common';

import { ENV } from '../../../shared/config/config.module.js';
import type { Env } from '../../../shared/config/env.js';
import type { Mailer, OutgoingEmail } from '../application/mailer.port.js';

const RESEND_URL = 'https://api.resend.com/emails';
const TIMEOUT_MS = 10_000;

// Envio pela API HTTP do Resend, sem SDK. Resposta fora de 2xx, ou sem resposta em 10 s, lança:
// a fila tenta de novo (AC-179). A chave vai só no cabeçalho, nunca no log.
@Injectable()
export class ResendMailer implements Mailer {
  constructor(@Inject(ENV) private readonly env: Env) {}

  async send({ to, subject, html, text, idempotencyKey }: OutgoingEmail): Promise<void> {
    const response = await fetch(RESEND_URL, {
      method: 'POST',
      // O Resend ignora, por 24 horas, um segundo envio com a mesma chave.
      headers: { authorization: `Bearer ${this.env.RESEND_API_KEY}`, 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
      body: JSON.stringify({ from: this.env.EMAIL_FROM, to: [to], subject, html, text }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`o Resend respondeu ${response.status}`);
  }
}
