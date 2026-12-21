// Formatação dos e-mails: reais em pt-BR e datas no horário de Brasília (AC-178).
const TIME_ZONE = 'America/Sao_Paulo';

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

const dateOnly = new Intl.DateTimeFormat('pt-BR', {
  timeZone: TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

const dateAndTime = new Intl.DateTimeFormat('pt-BR', {
  timeZone: TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/** Data que chega num evento: o JSON da fila traz texto ISO, o código pode passar um Date. */
export type DateInput = Date | string;

function toDate(value: DateInput): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new RangeError(`Data inválida: ${String(value)}`);
  return date;
}

/** Centavos inteiros em reais: 12990 → "R$ 129,90". */
export function formatMoney(cents: number): string {
  if (!Number.isInteger(cents)) throw new RangeError(`Valor em centavos inválido: ${cents}`);
  return money.format(cents / 100);
}

/** "24/12/2026", no dia de Brasília. */
export function formatDate(value: DateInput): string {
  return dateOnly.format(toDate(value));
}

/** "24/12/2026 21:30", no horário de Brasília. */
export function formatDateTime(value: DateInput): string {
  return dateAndTime.format(toDate(value)).replace(',', '');
}
