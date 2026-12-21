import { describe, expect, it } from 'vitest';

import { formatDate, formatDateTime, formatMoney } from './format.js';
import {
  latePaymentRefundedEmail,
  orderExpiredEmail,
  orderPaidBuyerEmail,
  orderPaidSellerEmail,
  type Email,
} from './index.js';
import { sampleBuyer, sampleExpired, sampleRefunded, sampleSeller } from './samples.js';

// O Intl põe um espaço sem quebra entre "R$" e o número, e o React separa trechos do mesmo
// parágrafo com comentários; nos testes ficam espaço comum e texto corrido.
const plain = (value: string) => value.replace(/\u00a0/g, ' ').replace(/<!-- -->/g, '');

const FOOTER = 'Vitrine · marketplace de moda com várias lojas';

async function allEmails(): Promise<Record<string, Email>> {
  return {
    'pedido pago (comprador)': await orderPaidBuyerEmail(sampleBuyer),
    'pedido pago (loja)': await orderPaidSellerEmail(sampleSeller),
    'pagamento não concluído': await orderExpiredEmail(sampleExpired),
    'Pix devolvido': await latePaymentRefundedEmail(sampleRefunded),
  };
}

describe('formatação', () => {
  it('mostra os centavos em reais, no padrão pt-BR', () => {
    expect(plain(formatMoney(12990))).toBe('R$ 129,90');
    expect(plain(formatMoney(100000))).toBe('R$ 1.000,00');
    expect(plain(formatMoney(5))).toBe('R$ 0,05');
    expect(plain(formatMoney(0))).toBe('R$ 0,00');
  });

  it('recusa valor que não é um número inteiro de centavos', () => {
    expect(() => formatMoney(10.5)).toThrow(RangeError);
    expect(() => formatMoney(Number.NaN)).toThrow(RangeError);
  });

  it('mostra datas no horário de Brasília, não no de UTC', () => {
    // 01:30 UTC de 21/12 ainda é a noite de 20/12 em Brasília (UTC-3).
    expect(formatDate('2026-12-21T01:30:00.000Z')).toBe('20/12/2026');
    expect(formatDateTime('2026-12-21T01:30:00.000Z')).toBe('20/12/2026 22:30');
    expect(formatDateTime(new Date('2026-06-15T12:00:00.000Z'))).toBe('15/06/2026 09:00');
  });

  it('recusa data inválida em vez de escrever "Invalid Date" no e-mail', () => {
    expect(() => formatDate('ontem')).toThrow(RangeError);
  });
});

describe('modelos de e-mail', () => {
  it.each([
    ['pedido pago (comprador)'],
    ['pedido pago (loja)'],
    ['pagamento não concluído'],
    ['Pix devolvido'],
  ])('%s: o conteúdo não muda sem querer (snapshot)', async (name) => {
    const email = (await allEmails())[name] as Email;
    expect(email.subject).toMatchSnapshot('assunto');
    expect(email.text).toMatchSnapshot('texto');
    expect(email.html).toMatchSnapshot('html');
  });

  it('@spec:AC-178 todo e-mail sai com assunto, HTML e uma versão em texto sem marcação', async () => {
    for (const [name, email] of Object.entries(await allEmails())) {
      expect(email.subject, name).not.toBe('');
      expect(email.html, name).toContain('<html');
      expect(email.html, name).toContain('lang="pt-BR"');
      expect(email.text.trim(), name).not.toBe('');
      expect(email.text, name).not.toMatch(/<\/?(html|body|div|table|td|p|a)\b/i);
    }
  });

  it('@spec:AC-178 todo e-mail leva o link para o pedido no site e o rodapé da Vitrine, no HTML e no texto', async () => {
    const links: Record<string, string> = {
      'pedido pago (comprador)': sampleBuyer.orderUrl,
      'pedido pago (loja)': sampleSeller.orderUrl,
      'pagamento não concluído': sampleExpired.cartUrl,
      'Pix devolvido': sampleRefunded.orderUrl,
    };
    for (const [name, email] of Object.entries(await allEmails())) {
      const link = links[name] as string;
      expect(email.html, name).toContain(`href="${link}"`);
      expect(email.text, name).toContain(link);
      expect(plain(email.html), name).toContain(FOOTER);
      expect(plain(email.text), name).toContain(FOOTER);
    }
  });

  it('@spec:AC-178 o comprador recebe o resumo por loja, com valores em reais e datas de Brasília', async () => {
    const email = await orderPaidBuyerEmail(sampleBuyer);
    const text = plain(email.text);

    expect(email.subject).toBe('Pedido VT-48213 confirmado');
    expect(text).toContain('Ateliê Aurora');
    expect(text).toContain('Casa Mar');
    expect(text).toContain('1× Vestido midi linho (M · Areia) — R$ 259,90');
    expect(text).toContain('2× Lenço de seda — R$ 99,00');
    expect(text).toContain('Frete — R$ 18,90');
    expect(text).toContain('Total da loja — R$ 377,80');
    expect(text).toContain('Total da loja — R$ 129,90');
    expect(text).toContain('Total do pedido — R$ 507,70');
    // pago às 01:30 UTC = 22:30 de 20/12 em Brasília; prazos de 02:30 UTC e 15:00 UTC
    expect(text).toContain('20/12/2026 22:30');
    expect(text).toContain('A Ateliê Aurora envia até 23/12/2026.');
    expect(text).toContain('A Casa Mar envia até 23/12/2026.');
    expect(text).not.toContain('21/12/2026');
  });

  it('@spec:AC-178 a loja recebe só os itens dela e o prazo de envio', async () => {
    const email = await orderPaidSellerEmail(sampleSeller);
    const text = plain(email.text);

    expect(email.subject).toBe('Nova venda: despache até 23/12/2026');
    expect(text).toContain('Nova venda na Ateliê Aurora');
    expect(text).toContain('Despache até 23/12/2026');
    expect(text).toContain('1× Vestido midi linho (M · Areia) — R$ 259,90');
    expect(text).toContain('Total da loja — R$ 377,80');
    expect(text).not.toContain('Camisa de algodão');
    expect(text).not.toContain('Casa Mar');
    expect(text).not.toContain('Marina');
  });

  it('@spec:AC-178 trata o pedido de uma só loja sem falar em "lojas" no plural', async () => {
    const [first] = sampleBuyer.stores;
    const email = await orderPaidBuyerEmail({
      ...sampleBuyer,
      stores: [first!],
      totalCents: first!.totalCents,
    });
    expect(email.text).toContain('itens de 1 loja');
  });

  it('@spec:AC-180 o comprador recebe "pagamento não concluído" com o link para refazer o carrinho', async () => {
    const email = await orderExpiredEmail(sampleExpired);

    expect(email.subject).toBe('Pagamento não concluído');
    expect(email.html).toContain(`href="${sampleExpired.cartUrl}"`);
    expect(email.text).toContain(sampleExpired.cartUrl);
    expect(plain(email.text)).toContain('Refazer meu carrinho');
    expect(plain(email.text)).toContain('R$ 507,70');
    expect(plain(email.text)).toContain('Nada foi cobrado');
  });

  it('@spec:AC-180 o comprador recebe "seu Pix foi devolvido" com o valor e o motivo', async () => {
    const email = await latePaymentRefundedEmail(sampleRefunded);
    const text = plain(email.text);

    expect(email.subject).toBe('Seu Pix foi devolvido');
    expect(text).toContain('R$ 507,70');
    expect(text).toContain(`Motivo: ${sampleRefunded.reason}`);
    expect(text).toContain('21/12/2026 11:05');
  });

  it('não deixa texto vindo de fora virar HTML (nome de produto malicioso)', async () => {
    const [first] = sampleBuyer.stores;
    const evil = {
      ...first!,
      items: [{ ...first!.items[0]!, title: '<script>alert(1)</script>' }],
    };
    const email = await orderPaidBuyerEmail({ ...sampleBuyer, stores: [evil] });

    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;');
  });
});
