import { formatMoney } from './format.js';
import { Layout, Paragraph } from './layout.js';
import { renderEmail } from './render-email.js';
import type { Email, OrderExpiredData } from './types.js';

export function OrderExpired({ buyerName, orderCode, cartUrl, totalCents }: OrderExpiredData) {
  return (
    <Layout
      preview="O prazo do pagamento acabou e nada foi cobrado."
      title="Pagamento não concluído"
      action={{ label: 'Refazer meu carrinho', href: cartUrl }}
    >
      <Paragraph>
        Olá, {buyerName}! O prazo para pagar o pedido {orderCode}, de {formatMoney(totalCents)},
        acabou e o pedido foi cancelado. Nada foi cobrado de você.
      </Paragraph>
      <Paragraph>
        Se ainda quiser a compra, é só montar o carrinho de novo pelo botão abaixo.
      </Paragraph>
    </Layout>
  );
}

export function orderExpiredEmail(data: OrderExpiredData): Promise<Email> {
  return renderEmail('Pagamento não concluído', <OrderExpired {...data} />);
}
