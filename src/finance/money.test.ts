import { describe, expect, it } from 'vitest';
import { amountText, AMOUNT_PROBLEM, formatMoney, formatRate, parseRate, parseAmount } from '@/finance/money';

describe('parseAmount', () => {
  it.each([
    ['1234', '1234.00'],
    ['1,234.5', '1234.50'],
    ['RD$ 1,234', '1234.00'],
    ['0', '0.00'],
    ['US$ 5.05', '5.05'],
    ['RD$\u00a01,234,567.89', '1234567.89'],
    [' \u00a012 \u00a0', '12.00'],
    ['007', '7.00'],
    ['999,999,999,999.99', '999999999999.99'],
  ])('reads %j as %s', (text, amount) => expect(parseAmount(text)).toBe(amount));

  it.each([
    '1.234,50',
    '1,23',
    '12,34,567',
    '1.234',
    '-5',
    '−5',
    '',
    'abc',
    '.5',
    '5.',
    '1 234',
    '0,123',
    '1e3',
    'RD$',
    '1000000000000',
    '1,000,000,000,000',
  ])('refuses %j', (text) => expect(parseAmount(text)).toBeNull());

  it('accepts a minus only when asked', () => {
    expect(parseAmount('-5', { negative: true })).toBe('-5.00');
    expect(parseAmount('−RD$ 1,040.50', { negative: true })).toBe('-1040.50');
    expect(parseAmount('RD$ -40', { negative: true })).toBe('-40.00');
    expect(parseAmount('-0', { negative: true })).toBe('0.00');
    expect(parseAmount('--5', { negative: true })).toBeNull();
    expect(parseAmount('-RD$ -5', { negative: true })).toBeNull();
  });

  it('refuses the symbol of another currency when the currency is known', () => {
    expect(parseAmount('US$ 100', { currency: 'DOP' })).toBeNull();
    expect(parseAmount('RD$ 100', { currency: 'USD' })).toBeNull();
    expect(parseAmount('RD$ 100', { currency: 'DOP' })).toBe('100.00');
    expect(parseAmount('US$ 100', { currency: 'USD' })).toBe('100.00');
    expect(parseAmount('100', { currency: 'USD' })).toBe('100.00');
    expect(parseAmount('-US$ 1', { currency: 'DOP', negative: true })).toBeNull();
    expect(parseAmount('US$ 100')).toBe('100.00');
    expect(parseAmount('RD$ 100')).toBe('100.00');
  });

  it('says how to write an amount', () => expect(AMOUNT_PROBLEM).toBe('Escribe el monto así: 1,234.50'));
});

describe('formatMoney', () => {
  it.each([
    [1234.5, undefined, 'RD$ 1,234.50'],
    [5, 'USD', 'US$ 5.00'],
    [-40, undefined, '−RD$ 40.00'],
    [0, undefined, 'RD$ 0.00'],
    [-0, undefined, 'RD$ 0.00'],
    [-0.001, 'USD', 'US$ 0.00'],
    [1234567.891, 'DOP', 'RD$ 1,234,567.89'],
    [999, 'DOP', 'RD$ 999.00'],
  ] as const)('shows %s %s as %s', (value, currency, text) => expect(formatMoney(value, currency)).toBe(text));
});

describe('amountText', () => {
  it.each([
    [0, '0.00'],
    [1234.5, '1,234.50'],
    [-1234.5, '−1,234.50'],
    [-0.001, '0.00'],
  ])('writes %s as a field takes it', (value, text) => {
    expect(amountText(value)).toBe(text);
    expect(parseAmount(text, { negative: true })).not.toBeNull();
  });
});

describe('parseRate', () => {
  it.each([
    ['60', '60.00'],
    ['60.5', '60.50'],
    [' 60.1234 ', '60.1234'],
    ['RD$ 1,060.125', '1060.125'],
    ['999,999.9999', '999999.9999'],
    ['0.0001', '0.0001'],
    ['060', '60.00'],
  ])('reads %s', (typed, rate) => {
    expect(parseRate(typed)).toEqual({ rate });
  });

  it.each(['0', '0.0000', '-5', '−5'])('refuses what is not above zero: %s', (typed) => {
    expect(parseRate(typed)).toEqual({ problem: 'La tasa debe ser mayor que cero.' });
  });

  it.each(['', 'abc', '1.234,5', '60,5', '60.12345', 'US$ 60', '.5'])('asks again for %s', (typed) => {
    expect(parseRate(typed)).toEqual({ problem: 'Escribe la tasa así: 60.50' });
  });

  it('refuses a million', () => {
    expect(parseRate('1,000,000')).toEqual({ problem: 'La tasa debe ser menor que 1,000,000.' });
  });
});

describe('formatRate', () => {
  it.each([
    [60, 'RD$ 60.00'],
    [60.5, 'RD$ 60.50'],
    [60.125, 'RD$ 60.125'],
    [1060.1234, 'RD$ 1,060.1234'],
  ])('shows %s with two to four decimals', (rate, shown) => {
    expect(formatRate(rate)).toBe(shown);
  });
});
