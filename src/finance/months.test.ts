import { describe, expect, it } from 'vitest';
import { currentDay, msToNextDay, addMonths, currentMonth, daysLeft, monthName } from '@/finance/months';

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
