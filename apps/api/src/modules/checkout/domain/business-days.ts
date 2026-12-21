// Prazo de envio da loja (RN-8, ASM-057): 3 dias úteis contados a partir do dia seguinte ao
// pagamento, no horário de Brasília, vencendo às 23h59. Segunda a sexta; feriados ficam de fora.

const DAY_MS = 86_400_000;
/** Brasília é UTC-3 o ano todo (sem horário de verão desde 2019). */
const BRASILIA_OFFSET_MS = -3 * 3_600_000;
const END_OF_DAY_MS = DAY_MS - 1;

export const SHIP_BUSINESS_DAYS = 3;

const isWeekend = (utcMidnight: number) => [0, 6].includes(new Date(utcMidnight).getUTCDay());

/** O último instante (23:59:59.999 em Brasília) do enésimo dia útil depois de `paidAt`. */
export function shipDeadline(paidAt: Date, businessDays = SHIP_BUSINESS_DAYS): Date {
  const local = new Date(paidAt.getTime() + BRASILIA_OFFSET_MS);
  let day = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  for (let counted = 0; counted < businessDays; ) {
    day += DAY_MS;
    if (!isWeekend(day)) counted++;
  }
  return new Date(day + END_OF_DAY_MS - BRASILIA_OFFSET_MS);
}
