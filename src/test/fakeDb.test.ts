import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFinanceApi } from '@/finance/api';
import { createFakeDb, type Row } from '@/test/fakeDb';

const row = (id: string, extra: Row): Row => ({ id, type: 'expense', amount: 100, occurred_on: '2027-01-10', ...extra });

const fake = () =>
  createFakeDb({
    categories: [
      { id: 'food', name: 'Comida', icon: 'cubiertos' },
      { id: 'home', name: 'Hogar', icon: 'casa', archived_at: '2027-01-01T00:00:00Z' },
      { id: 'debts', name: 'Deudas', icon: 'banco', role: 'debts' },
    ],
    rates: { '2027-01-01': 60 },
    movements: [
      row('old', { category_id: 'food', amount: 900, occurred_on: '2026-12-25' }),
      row('before', { category_id: 'food', amount: 50, occurred_on: '2026-12-21' }),
      row('early', { category_id: 'food', occurred_at: '2027-01-10T08:00:00-04:00', own_percent: 50 }),
      row('untimed', { category_id: 'food', amount: 10 }),
      row('late', { category_id: 'food', occurred_at: '2027-01-10T20:00:00-04:00', amount: 2, currency: 'USD' }),
      row('own-rate', { category_id: 'food', amount: 1, currency: 'USD', usd_rate: 62.5, occurred_on: '2027-01-11' }),
      row('back', { category_id: 'home', type: 'refund', amount: 40 }),
      row('held', { category_id: 'food', status: 'held', occurred_on: '2027-01-09' }),
      row('gone', { category_id: 'food', status: 'discarded' }),
      row('salary', { type: 'income' }),
      row('loan', { type: 'debt_payment', amount: 300 }),
      row('loose', { amount: 7 }),
    ],
  });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-20T12:00:00-04:00'));
});
afterEach(() => vi.useRealTimers());

describe('the reads of the fake database', () => {
  const api = () => createFinanceApi(fake().client);

  it('lists what makes up a category, newest first', async () => {
    const found = await api().categoryMovements('2027-01-01', 'food');
    expect(found.map((m) => m.id)).toEqual(['own-rate', 'late', 'early', 'untimed', 'held']);
    expect(found[1]).toMatchObject({ amount: 2, currency: 'USD', usdRate: 60, pesos: 120, ownPesos: 120, held: false });
    expect(found[2]).toMatchObject({ usdRate: null, pesos: 100, ownPercent: 50, ownPesos: 50, source: 'manual' });
    expect(found[4]).toMatchObject({ held: true, occurredAt: null, merchant: '', note: '', accountId: null });
    expect((await api().categoryMovements('2027-01-01', 'debts')).map((m) => m.id)).toEqual(['loan']);
    expect((await api().categoryMovements('2027-01-01', null)).map((m) => m.id)).toEqual(['loose']);
    await expect(api().categoryMovements('2027-01-01', 'nope')).rejects.toMatchObject({ message: 'not_found' });
  });

  it('refuses what the database refuses', async () => {
    const invalid = { message: 'invalid_month' };
    await expect(api().categoryMovements('2027-01-02', 'nope')).rejects.toMatchObject(invalid);
    await expect(api().comparison('2027-01-31')).rejects.toMatchObject(invalid);
    await expect(api().top('2027-01-15', 3)).rejects.toMatchObject(invalid);
    for (const count of [0, 21]) {
      await expect(api().top('2027-01-01', count)).rejects.toMatchObject({ message: 'invalid_amount' });
    }
    await expect(api().top('2027-01-01', 20)).resolves.toMatchObject({ othersCount: 0 });
  });

  it('has no amount in pesos without a rate', async () => {
    const db = createFakeDb({ movements: [row('usd', { currency: 'USD' })] });
    const api = createFinanceApi(db.client);
    expect((await api.categoryMovements('2027-01-01', null))[0]).toMatchObject({ pesos: null, ownPesos: null });
    expect((await api.comparison('2027-01-01')).missingRate).toBe(true);
  });

  it('compares the month in progress up to the same day', async () => {
    expect(await api().comparison('2027-01-01')).toEqual({
      month: '2027-01-01',
      previous: '2026-12-01',
      throughDay: 20,
      // 50 + 10 + 120 + 62.50 - 40 + 300 + 7
      currentTotal: 509.5,
      previousTotal: 0,
      previousFullTotal: 950,
      missingRate: false,
      categories: [
        { id: 'food', name: 'Comida', icon: 'cubiertos', archived: false, current: 242.5, previous: 0 },
        { id: 'home', name: 'Hogar', icon: 'casa', archived: true, current: -40, previous: 0 },
        { id: 'debts', name: 'Deudas', icon: 'banco', archived: false, current: 300, previous: 0 },
        { id: null, name: 'Sin categoría', icon: 'estrella', archived: false, current: 7, previous: 0 },
      ],
    });
    expect(await api().comparison('2026-12-01')).toMatchObject({ throughDay: null, currentTotal: 950 });
    vi.setSystemTime(new Date('2027-01-31T12:00:00-04:00'));
    expect(await api().comparison('2027-01-01')).toMatchObject({ throughDay: 31, previousTotal: 950 });
  });

  it('gives the categories where most was spent, with refunds apart', async () => {
    expect(await api().top('2027-01-01', 2)).toEqual({
      totalPositive: 549.5,
      refunds: -40,
      others: 7,
      othersCount: 1,
      top: [
        { id: 'debts', name: 'Deudas', icon: 'banco', spent: 300 },
        { id: 'food', name: 'Comida', icon: 'cubiertos', spent: 242.5 },
      ],
    });
  });
});
