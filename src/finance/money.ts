import type { Currency } from '@/finance/types';

export const AMOUNT_PROBLEM = 'Escribe el monto así: 1,234.50';

const SYMBOLS: Record<Currency, string> = { DOP: 'RD$', USD: 'US$' };
export const currencySymbol = (currency: Currency) => SYMBOLS[currency];

/** A minus, the currency symbol and a minus again (only one may be there), then commas by thousands or none. */
const AMOUNT = /^([-−])?\s*(?:((?:RD|US)\$)\s*)?([-−])?([1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

/**
 * What was typed as the database takes it, such as '1234.50', or null when it is not clearly
 * an amount: better to ask again than to save another number. With a `currency`, the symbol
 * of the other one is refused.
 */
export function parseAmount(
  text: string,
  { negative = false, currency }: { negative?: boolean; currency?: Currency } = {},
): string | null {
  // Both ends and the gap after the currency may carry non-breaking spaces; \s and trim cover them.
  const match = AMOUNT.exec(text.trim());
  if (!match) return null;
  const [, before, symbol, after, whole, cents = ''] = match;
  if (currency && symbol && symbol !== SYMBOLS[currency]) return null;
  const minus = before ?? after;
  if (minus && (!negative || (before && after))) return null;
  const digits = whole!.replaceAll(',', '');
  // numeric(14,2) holds 12 digits before the point.
  if (digits.length > 12) return null;
  const amount = `${digits.replace(/^0+(?=\d)/, '')}.${cents.padEnd(2, '0')}`;
  return minus && amount !== '0.00' ? `-${amount}` : amount;
}

/** A number as an amount field takes it, without the symbol: '1,234.50'. */
export function amountText(value: number): string {
  const absolute = Math.abs(value).toFixed(2);
  const sign = value < 0 && absolute !== '0.00' ? '−' : '';
  return `${sign}${absolute.replace(/\B(?=(\d{3})+\.)/g, ',')}`;
}

/** Only shows: the numbers come already calculated. */
export function formatMoney(value: number, currency: Currency = 'DOP'): string {
  const text = amountText(value);
  const sign = text.startsWith('−') ? '−' : '';
  return `${sign}${SYMBOLS[currency]} ${text.slice(sign.length)}`;
}

export const RATE_PROBLEM = 'Escribe la tasa así: 60.50';

/** As a rate is typed: commas by thousands or none, and up to 4 decimals. */
const RATE = /^([-−])?\s*(?:RD\$\s*)?([1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.(\d{1,4}))?$/;

/**
 * A dollar rate as the database takes it, at least 2 decimals, such as '60.50'; or why it
 * cannot be saved. It stays text all the way.
 */
export function parseRate(text: string): { rate: string; problem?: never } | { problem: string; rate?: never } {
  const match = RATE.exec(text.trim());
  if (!match) return { problem: RATE_PROBLEM };
  const [, minus, whole, decimals = ''] = match;
  const digits = whole!.replaceAll(',', '').replace(/^0+(?=\d)/, '');
  if (minus || !/[1-9]/.test(digits + decimals)) return { problem: 'La tasa debe ser mayor que cero.' };
  // numeric(10,4) holds 6 digits before the point.
  if (digits.length > 6) return { problem: 'La tasa debe ser menor que 1,000,000.' };
  return { rate: `${digits}.${decimals.padEnd(2, '0')}` };
}

/** A rate as its field takes it, with 2 to 4 decimals: '1,060.125'. */
export const rateText = (rate: number): string =>
  rate
    .toFixed(4)
    .replace(/0{1,2}$/, '')
    .replace(/\B(?=(\d{3})+\.)/g, ',');

export const formatRate = (rate: number): string => `${SYMBOLS.DOP} ${rateText(rate)}`;
