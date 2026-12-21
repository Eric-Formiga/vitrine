// Dados de exemplo: alimentam a pré-visualização (`pnpm dev`) e os testes.
import type {
  LatePaymentRefundedData,
  OrderExpiredData,
  OrderPaidBuyerData,
  OrderPaidSellerData,
  StoreOrderData,
} from './types.js';

const SITE = 'https://vitrine.example.com';

export const sampleStores: StoreOrderData[] = [
  {
    storeName: 'Ateliê Aurora',
    items: [
      {
        title: 'Vestido midi linho',
        variant: 'M · Areia',
        quantity: 1,
        unitPriceCents: 25990,
        totalCents: 25990,
      },
      { title: 'Lenço de seda', quantity: 2, unitPriceCents: 4950, totalCents: 9900 },
    ],
    subtotalCents: 35890,
    shippingCents: 1890,
    totalCents: 37780,
    shipBy: '2026-12-24T02:30:00.000Z',
  },
  {
    storeName: 'Casa Mar',
    items: [
      {
        title: 'Camisa de algodão',
        variant: 'G · Branco',
        quantity: 1,
        unitPriceCents: 12990,
        totalCents: 12990,
      },
    ],
    subtotalCents: 12990,
    shippingCents: 0,
    totalCents: 12990,
    shipBy: '2026-12-23T15:00:00.000Z',
  },
];

export const sampleBuyer: OrderPaidBuyerData = {
  buyerName: 'Marina',
  orderCode: 'VT-48213',
  orderUrl: `${SITE}/conta/pedidos/48213`,
  // 22h30 em Brasília (UTC-3), já no dia seguinte em UTC: prova o fuso nos testes.
  paidAt: '2026-12-21T01:30:00.000Z',
  stores: sampleStores,
  totalCents: 50770,
};

export const sampleSeller: OrderPaidSellerData = {
  orderCode: 'VT-48213',
  orderUrl: `${SITE}/minha-loja/pedidos/48213`,
  paidAt: sampleBuyer.paidAt,
  store: sampleStores[0] as StoreOrderData,
};

export const sampleExpired: OrderExpiredData = {
  buyerName: 'Marina',
  orderCode: 'VT-48213',
  cartUrl: `${SITE}/carrinho`,
  totalCents: 50770,
};

export const sampleRefunded: LatePaymentRefundedData = {
  buyerName: 'Marina',
  orderCode: 'VT-48213',
  orderUrl: `${SITE}/conta/pedidos/48213`,
  amountCents: 50770,
  reason: 'o Pix foi pago depois do prazo e os itens já tinham voltado para o estoque.',
  refundedAt: '2026-12-21T14:05:00.000Z',
};
