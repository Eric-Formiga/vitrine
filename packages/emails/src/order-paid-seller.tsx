import { StoreSummary } from './items.js';
import { formatDate, formatDateTime } from './format.js';
import { Layout, Paragraph } from './layout.js';
import { renderEmail } from './render-email.js';
import type { Email, OrderPaidSellerData } from './types.js';

export function OrderPaidSeller({ orderCode, orderUrl, paidAt, store }: OrderPaidSellerData) {
  const shipBy = formatDate(store.shipBy);
  return (
    <Layout
      preview={`Despache até ${shipBy}.`}
      title={`Nova venda na ${store.storeName}`}
      action={{ label: 'Ver o pedido e despachar', href: orderUrl }}
    >
      <Paragraph>
        O pedido {orderCode} foi pago em {formatDateTime(paidAt)}. Despache até {shipBy}. Os dados
        de entrega estão no pedido.
      </Paragraph>
      <StoreSummary store={store} showName={false} shipNote="Valores desta venda." />
    </Layout>
  );
}

export function orderPaidSellerEmail(data: OrderPaidSellerData): Promise<Email> {
  return renderEmail(
    `Nova venda: despache até ${formatDate(data.store.shipBy)}`,
    <OrderPaidSeller {...data} />,
  );
}
