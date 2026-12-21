import { formatDateTime, formatMoney } from './format.js';
import { Layout, Paragraph } from './layout.js';
import { renderEmail } from './render-email.js';
import type { Email, LatePaymentRefundedData } from './types.js';

export function LatePaymentRefunded({
  buyerName,
  orderCode,
  orderUrl,
  amountCents,
  reason,
  refundedAt,
}: LatePaymentRefundedData) {
  const amount = formatMoney(amountCents);
  return (
    <Layout
      preview={`Devolvemos ${amount} do seu Pix.`}
      title="Seu Pix foi devolvido"
      action={{ label: 'Ver meu pedido', href: orderUrl }}
    >
      <Paragraph>
        Olá, {buyerName}! Devolvemos {amount} do pedido {orderCode} em {formatDateTime(refundedAt)}.
      </Paragraph>
      <Paragraph>Motivo: {reason}</Paragraph>
      <Paragraph>
        O valor volta para a conta que fez o Pix, e o prazo para aparecer depende do seu banco.
      </Paragraph>
    </Layout>
  );
}

export function latePaymentRefundedEmail(data: LatePaymentRefundedData): Promise<Email> {
  return renderEmail('Seu Pix foi devolvido', <LatePaymentRefunded {...data} />);
}
