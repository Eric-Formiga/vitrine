// Frete de cada loja no carrinho (AC-149, ASM-047, ASM-048): uma remessa por loja, com o valor da
// região na tabela dela, grátis a partir do limite que ela define sobre o subtotal dela.
import type { Region } from '../../../shared/text/zip-region.js';

export interface StoreShipping {
  rates: Record<Region, number>;
  freeShippingThresholdCents: number | null;
  handlingDays: number;
}

export type ShippingQuote = { status: 'ok'; priceCents: number; free: boolean; handlingDays: number } | { status: 'unavailable' };

/** `settings` nulo: a loja não configurou o frete, e ainda não dá para comprar dela. */
export function quoteShipping(settings: StoreShipping | null, region: Region, subtotalCents: number): ShippingQuote {
  if (!settings) return { status: 'unavailable' };
  const free = settings.freeShippingThresholdCents !== null && subtotalCents >= settings.freeShippingThresholdCents;
  return { status: 'ok', priceCents: free ? 0 : settings.rates[region], free, handlingDays: settings.handlingDays };
}
