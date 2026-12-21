// Porta do envio de e-mail (spec 09): o Resend em produção, o log em desenvolvimento e testes.
export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** O mesmo em toda nova tentativa do mesmo e-mail: o provedor não manda duas vezes. */
  idempotencyKey: string;
}

export interface Mailer {
  /** Lança se o provedor recusar: a fila tenta de novo. */
  send(email: OutgoingEmail): Promise<void>;
}

export const MAILER = Symbol('MAILER');
