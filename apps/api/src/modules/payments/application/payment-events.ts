import { Injectable } from '@nestjs/common';

import type { Payment } from './payment-gateway.port.js';

/** Um aviso do Asaas sobre uma cobrança, já com o estado reconsultado na API (não o do aviso). */
export interface PaymentNotice {
  /** O tipo do aviso, ex.: PAYMENT_RECEIVED, PAYMENT_CREDIT_CARD_CAPTURE_REFUSED. */
  eventType: string;
  payment: Payment;
}

type Listener = (notice: PaymentNotice) => Promise<void>;

// Quem reage aos pagamentos se inscreve aqui (o checkout, na feature confirmacao): o módulo de
// pagamentos avisa sem depender de quem ouve (ADR-0002). Um ouvinte que lança faz o aviso do
// Asaas não ser marcado como processado, e o reenvio do Asaas tenta de novo.
@Injectable()
export class PaymentEvents {
  private readonly listeners: Listener[] = [];

  subscribe(listener: Listener): void {
    this.listeners.push(listener);
  }

  async publish(notice: PaymentNotice): Promise<void> {
    for (const listener of this.listeners) await listener(notice);
  }
}
