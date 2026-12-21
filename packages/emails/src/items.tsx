import { Section, Text } from '@react-email/components';
import type { CSSProperties } from 'react';

import { formatMoney } from './format.js';
import { colors, styles } from './layout.js';
import type { OrderItemData, StoreOrderData } from './types.js';

const cell = {
  fontSize: '14px',
  lineHeight: '20px',
  color: colors.ink,
  margin: '4px 0',
} satisfies CSSProperties;

// Cada linha é um parágrafo só ("Frete — R$ 18,90"): na versão em texto, uma tabela de duas
// colunas viraria o rótulo e o valor em linhas separadas.
function Line({
  label,
  cents,
  strong = false,
}: {
  label: string;
  cents: number;
  strong?: boolean;
}) {
  return (
    <Text
      style={{ ...cell, fontWeight: strong ? 700 : 400 }}
    >{`${label} — ${formatMoney(cents)}`}</Text>
  );
}

function itemLabel(item: OrderItemData): string {
  const detail = item.variant ? ` (${item.variant})` : '';
  return `${item.quantity}× ${item.title}${detail}`;
}

export function TotalRow({
  label,
  cents,
  strong = false,
}: {
  label: string;
  cents: number;
  strong?: boolean;
}) {
  return <Line label={label} cents={cents} strong={strong} />;
}

export interface StoreSummaryProps {
  store: StoreOrderData;
  /** Título da loja: o comprador vê o nome de cada uma; a própria loja não precisa dele. */
  showName: boolean;
  /** Frase do prazo de envio, já pronta (a do comprador e a da loja são diferentes). */
  shipNote: string;
}

/** Itens, frete e total de uma loja, com o prazo de envio dela. */
export function StoreSummary({ store, showName, shipNote }: StoreSummaryProps) {
  return (
    <Section style={{ margin: '0 0 16px' }}>
      {showName ? (
        <Text style={{ ...styles.paragraph, fontWeight: 700, margin: '0 0 4px' }}>
          {store.storeName}
        </Text>
      ) : null}
      {store.items.map((item, index) => (
        <Line
          key={`${item.title}-${item.variant ?? ''}-${index}`}
          label={itemLabel(item)}
          cents={item.totalCents}
        />
      ))}
      <TotalRow label="Frete" cents={store.shippingCents} />
      <TotalRow label="Total da loja" cents={store.totalCents} strong />
      <Text style={styles.muted}>{shipNote}</Text>
    </Section>
  );
}
