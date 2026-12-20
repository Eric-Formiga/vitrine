// Leitura conferida do carrinho (AC-143, AC-144): a cada leitura, preço, estoque e situação de
// cada item são recalculados. Regra pura: recebe as linhas como estão no banco e devolve o que
// mostrar e o que gravar.
import { MAX_QUANTITY } from './cart.js';

export interface CartLine {
  itemId: string;
  variantId: string;
  productSlug: string;
  title: string;
  coverPath: string | null;
  size: string;
  color: string;
  store: { id: string; slug: string; name: string };
  priceCents: number;
  compareAtCents: number | null;
  /** O preço que o comprador viu por último (ASM-046). */
  priceSeenCents: number;
  quantity: number;
  /** Estoque menos o reservado. */
  free: number;
  /** Produto ativo, loja aprovada e variante na grade. */
  sellable: boolean;
  addedAt: Date;
}

export interface ReviewedItem extends Omit<CartLine, 'priceSeenCents' | 'free' | 'sellable' | 'store' | 'addedAt'> {
  available: boolean;
  adjusted: boolean;
  priceChanged: { fromCents: number; toCents: number } | null;
  totalCents: number;
}

export interface ReviewedGroup {
  store: CartLine['store'];
  items: ReviewedItem[];
  /** Só dos disponíveis. */
  subtotalCents: number;
}

export interface CartReview {
  groups: ReviewedGroup[];
  itemCount: number;
  subtotalCents: number;
  /** O que a leitura grava: quantidade ajustada e preço visto (ASM-046). */
  updates: { itemId: string; quantity: number; priceSeenCents: number }[];
}

function reviewLine(line: CartLine): { item: ReviewedItem; update?: CartReview['updates'][number] } {
  const available = line.sellable && line.free > 0;
  const quantity = available ? Math.min(line.quantity, line.free, MAX_QUANTITY) : line.quantity;
  const priceChanged = available && line.priceCents !== line.priceSeenCents ? { fromCents: line.priceSeenCents, toCents: line.priceCents } : null;
  const item: ReviewedItem = {
    itemId: line.itemId,
    variantId: line.variantId,
    productSlug: line.productSlug,
    title: line.title,
    coverPath: line.coverPath,
    size: line.size,
    color: line.color,
    priceCents: line.priceCents,
    compareAtCents: line.compareAtCents,
    quantity,
    available,
    adjusted: quantity !== line.quantity,
    priceChanged,
    totalCents: available ? line.priceCents * quantity : 0,
  };
  const changed = item.adjusted || priceChanged !== null;
  return changed ? { item, update: { itemId: line.itemId, quantity, priceSeenCents: line.priceCents } } : { item };
}

/** Agrupa por loja (na ordem em que a loja entrou no carrinho) e soma só o que está disponível. */
export function reviewCart(lines: readonly CartLine[]): CartReview {
  const ordered = lines.toSorted((a, b) => a.addedAt.getTime() - b.addedAt.getTime() || a.itemId.localeCompare(b.itemId));
  const groups = new Map<string, ReviewedGroup>();
  const updates: CartReview['updates'] = [];
  for (const line of ordered) {
    const { item, update } = reviewLine(line);
    if (update) updates.push(update);
    const group = groups.get(line.store.id) ?? { store: line.store, items: [], subtotalCents: 0 };
    group.items.push(item);
    group.subtotalCents += item.totalCents;
    groups.set(line.store.id, group);
  }
  const all = [...groups.values()];
  return { groups: all, itemCount: lines.length, subtotalCents: all.reduce((sum, g) => sum + g.subtotalCents, 0), updates };
}
