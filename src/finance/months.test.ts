import { describe, expect, it } from 'vitest';
import {
  addMonths,
  currentDay,
  currentMonth,
  dayName,
  daysLeft,
  fullDate,
  monthName,
  msToNextDay,
  timeOf,
  momentOf,
  timeAgo,
} from '@/finance/months';

const at = (text: string) => new Date(text);

describe('months', () => {
  it('says the month in Santo Domingo, not in UTC', () => {
    expect(currentMonth(at('2027-02-01T03:30:00Z'))).toBe('2027-01-01');
    expect(currentMonth(at('2027-02-01T04:00:00Z'))).toBe('2027-02-01');
    expect(currentMonth(at('2027-01-01T03:59:00Z'))).toBe('2026-12-01');
  });

  it.each([
    ['2027-01-01', 1, '2027-02-01'],
    ['2027-12-01', 1, '2028-01-01'],
    ['2027-01-01', -1, '2026-12-01'],
    ['2027-03-01', -15, '2025-12-01'],
    ['2027-03-01', 0, '2027-03-01'],
  ])('adds to %s %i months', (month, n, result) => expect(addMonths(month, n)).toBe(result));

  it('names a month', () => {
    expect(monthName('2027-01-01')).toBe('Enero de 2027');
    expect(monthName('2026-09-01')).toBe('Septiembre de 2026');
    expect(monthName('2026-12-01')).toBe('Diciembre de 2026');
  });

  it('counts today among the days left', () => {
    expect(daysLeft('2027-01-01', at('2027-01-20T12:00:00-04:00'))).toBe(12);
    expect(daysLeft('2027-01-01', at('2027-01-31T23:30:00-04:00'))).toBe(1);
    expect(daysLeft('2028-02-01', at('2028-02-01T12:00:00-04:00'))).toBe(29);
  });

  it('has no days left to count for another month', () => {
    expect(daysLeft('2026-12-01', at('2027-01-20T12:00:00-04:00'))).toBeNull();
    expect(daysLeft('2027-02-01', at('2027-01-20T12:00:00-04:00'))).toBeNull();
  });
});

describe('the day in Santo Domingo', () => {
  it('changes at its own midnight', () => {
    expect(currentDay(new Date('2027-02-01T03:59:59Z'))).toBe('2027-01-31');
    expect(currentDay(new Date('2027-02-01T04:00:00Z'))).toBe('2027-02-01');
  });

  it.each([
    ['2027-01-31T23:59:00-04:00', 60_000],
    ['2027-01-31T23:59:59.250-04:00', 750],
    ['2027-02-01T00:00:00-04:00', 86_400_000],
    ['2027-03-10T12:30:15-04:00', 41_385_000],
  ])('from %s the next one is %d ms away', (now, ms) => expect(msToNextDay(new Date(now))).toBe(ms));
});

describe('the date and time of a movement', () => {
  it('names a plain date without moving it to another day', () => {
    expect(dayName('2027-01-18')).toBe('Lunes 18 de enero');
    expect(dayName('2027-01-01')).toBe('Viernes 1 de enero');
    expect(fullDate('2026-12-31')).toBe('Jueves 31 de diciembre de 2026');
  });

  it.each([
    ['2027-01-18T19:45:00+00:00', '3:45 p. m.'],
    ['2027-01-18T04:05:00+00:00', '12:05 a. m.'],
    ['2027-01-18T12:00:00-04:00', '12:00 p. m.'],
    ['2027-01-18T03:59:00+00:00', '11:59 p. m.'],
  ])('shows %s as the time of Santo Domingo', (instant, shown) => {
    expect(timeOf(instant).replaceAll('\u00a0', ' ')).toBe(shown);
  });
});

describe('how long ago', () => {
  const now = new Date('2027-01-20T12:00:00-04:00');
  it.each([
    ['2027-01-20T11:59:30-04:00', 'hace un momento'],
    ['2027-01-20T12:00:30-04:00', 'hace un momento'],
    ['2027-01-20T11:59:00-04:00', 'hace 1 minuto'],
    ['2027-01-20T11:01:00-04:00', 'hace 59 minutos'],
    ['2027-01-20T11:00:00-04:00', 'hace 1 hora'],
    ['2027-01-19T13:00:00-04:00', 'hace 23 horas'],
    ['2027-01-19T12:00:00-04:00', 'hace 1 día'],
    ['2027-01-10T12:00:00-04:00', 'hace 10 días'],
  ])('%s is %s', (instant, words) => {
    expect(timeAgo(instant, now)).toBe(words);
  });

  it('names the day and time of an instant in Santo Domingo', () => {
    expect(momentOf('2027-01-19T02:30:00+00:00').replace(/\u00a0/g, ' ')).toBe('lunes 18 de enero, 10:30 p. m.');
  });
});
