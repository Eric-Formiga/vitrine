import { Hr } from '@react-email/components';

import { StoreSummary, TotalRow } from './items.js';
import { formatDate, formatDateTime } from './format.js';
import { Layout, Paragraph, styles } from './layout.js';
import { renderEmail } from './render-email.js';
import type { Email, OrderPaidBuyerData } from './types.js';

export function OrderPaidBuyer({
  buyerName,
  orderCode,
  orderUrl,
  paidAt,
  stores,
  totalCents,
}: OrderPaidBuyerData) {
  const storeCount = stores.length === 1 ? '1 loja' : `${stores.length} lojas`;
  return (
    <Layout
      preview={`Recebemos o pagamento do pedido ${orderCode}.`}
      title={`Pedido ${orderCode} confirmado`}
      action={{ label: 'Ver meu pedido', href: orderUrl }}
    >
      <Paragraph>
        Olá, {buyerName}! Recebemos o seu pagamento em {formatDateTime(paidAt)}. Seu pedido tem
        itens de {storeCount}, e cada loja envia o dela.
      </Paragraph>
      {stores.map((store) => (
        <StoreSummary
          key={store.storeName}
          store={store}
          showName
          shipNote={`A ${store.storeName} envia até ${formatDate(store.shipBy)}.`}
        />
      ))}
      <Hr style={styles.hr} />
      <TotalRow label="Total do pedido" cents={totalCents} strong />
    </Layout>
  );
}

export function orderPaidBuyerEmail(data: OrderPaidBuyerData): Promise<Email> {
  return renderEmail(`Pedido ${data.orderCode} confirmado`, <OrderPaidBuyer {...data} />);
}
