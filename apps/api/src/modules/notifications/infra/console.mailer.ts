import { Injectable, Logger } from '@nestjs/common';

import type { Mailer, OutgoingEmail } from '../application/mailer.port.js';

/** "ana@exemplo.com" → "a***@exemplo.com": o log não guarda o endereço inteiro. */
export function maskEmail(address: string): string {
  const [user = '', domain = ''] = address.split('@');
  return `${user.slice(0, 1)}***@${domain}`;
}

// Sem RESEND_API_KEY (desenvolvimento e testes, AC-180): o e-mail vai para o log, com o assunto
// e o destinatário mascarado. O texto fica de fora: tem nome, itens e valores do pedido.
@Injectable()
export class ConsoleMailer implements Mailer {
  private readonly logger = new Logger('E-mails');

  async send({ to, subject }: OutgoingEmail): Promise<void> {
    this.logger.log({ to: maskEmail(to), subject, msg: 'e-mail não enviado (sem RESEND_API_KEY): só no log' });
  }
}
