import type { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { fails, insert, run, today, useDb, USER_A, USER_B } from './helpers';

const SANTO_DOMINGO_NOON = '2027-01-20T12:00:00-04:00';

interface Seed {
  food: string;
  home: string;
  debts: string;
  card: string;
  debit: string;
}

const category = (db: PGlite, user: string, name: string, position: number, role: string | null = null) =>
  insert(db, 'fin_categories', { user_id: user, name, icon: 'casa', position, role });

const account = (db: PGlite, user: string, kind: string, usd = false) =>
  insert(db, 'fin_accounts', { user_id: user, name: kind, kind, has_usd_line: usd });

const context = useDb<Seed>(async (db) => {
  await db.query('insert into auth.users (id) values ($1), ($2)', [USER_A, USER_B]);
  // No test depends on the real date.
  await today(db, '2027-01-20');
  await insert(db, 'fin_rates', { user_id: USER_A, month: '2027-01-01', usd_rate: 60 });
  return {
    food: await category(db, USER_A, 'Comida', 1),
    home: await category(db, USER_A, 'Hogar', 2),
    debts: await category(db, USER_A, 'Deudas', 3, 'debts'),
    card: await account(db, USER_A, 'credit'),
    debit: await account(db, USER_A, 'debit'),
  };
});
const a = { user: USER_A };
const b = { user: USER_B };

interface CategoryMonth {
  id: string | null;
  name: string;
  icon: string;
  archived: boolean;
  budget: number;
  spent: number;
}

interface Summary {
  month: string;
  usd_rate: number | null;
  budget: number;
  spent: number;
  left: number;
  income: number;
  held: number;
  missing_rate: boolean;
  categories: CategoryMonth[];
}

interface Balance {
  account_id: string;
  currency: string;
  balance: number;
  noted_at: string;
  missing_rate: boolean;
}

async function summary(db: PGlite, month = '2027-01-01', actor = a): Promise<Summary> {
  const { rows } = await run<{ v: Summary }>(db, actor, 'select public.fin_month_summary($1) as v', [month]);
  return rows[0]!.v;
}

async function balances(db: PGlite, actor = a): Promise<Balance[]> {
  const { rows } = await run<{ v: Balance[] }>(db, actor, 'select public.fin_account_balances() as v');
  return rows[0]!.v;
}

/** The balances of one account, by currency. */
const balanceOf = async (db: PGlite, id: string) =>
  Object.fromEntries((await balances(db)).filter((r) => r.account_id === id).map((r) => [r.currency, r.balance]));

const movement = (db: PGlite, over: Record<string, unknown> = {}) =>
  insert(db, 'fin_movements', {
    user_id: USER_A,
    occurred_on: '2027-01-15',
    type: 'expense',
    amount: 100,
    currency: 'DOP',
    ...over,
  });

const note = (db: PGlite, id: string, amount: number, currency = 'DOP', over: Record<string, unknown> = {}) =>
  insert(db, 'fin_balances', {
    user_id: USER_A,
    account_id: id,
    currency,
    amount,
    noted_at: '2027-01-10T12:00:00-04:00',
    ...over,
  });

const budget = (db: PGlite, id: string, amount: number, month = '2027-01-01', user = USER_A) =>
  insert(db, 'fin_budgets', { user_id: user, category_id: id, month, amount });

const rowOf = (s: Summary, id: string | null) => s.categories.find((c) => c.id === id);

describe('the month', () => {
  it('returns zeros and no categories to an account without anything', async () => {
    const { db } = context();
    expect(await summary(db, '2027-01-01', b)).toEqual({
      month: '2027-01-01',
      usd_rate: null,
      budget: 0,
      spent: 0,
      left: 0,
      income: 0,
      held: 0,
      missing_rate: false,
      categories: [],
    });
    expect(await balances(db, b)).toEqual([]);
  });

  it('subtracts everything spent, with or without a budget', async () => {
    const { db, data } = context();
    await budget(db, data.food, 1000);
    await movement(db, { category_id: data.food, amount: 300 });
    await movement(db, { amount: 50 });
    await movement(db, { type: 'debt_payment', amount: 200 });
    const row = (id: string | null, name: string, budget: number, spent: number) => ({
      id,
      name,
      icon: id === null ? 'estrella' : 'casa',
      archived: false,
      budget,
      spent,
    });
    expect(await summary(db)).toEqual({
      month: '2027-01-01',
      usd_rate: 60,
      budget: 1000,
      spent: 550,
      left: 450,
      income: 0,
      held: 0,
      missing_rate: false,
      categories: [
        row(data.food, 'Comida', 1000, 300),
        row(data.home, 'Hogar', 0, 0),
        row(data.debts, 'Deudas', 0, 200),
        row(null, 'Sin categoría', 0, 50),
      ],
    });
  });

  it('can have less than nothing left', async () => {
    const { db } = context();
    await movement(db, { amount: 40.25 });
    expect(await summary(db)).toMatchObject({ budget: 0, spent: 40.25, left: -40.25 });
  });

  it('keeps a debt payment in the category it was given', async () => {
    const { db, data } = context();
    await movement(db, { type: 'debt_payment', category_id: data.home, amount: 70 });
    const s = await summary(db);
    expect([rowOf(s, data.home)!.spent, rowOf(s, data.debts)!.spent]).toEqual([70, 0]);
  });

  it('leaves a debt payment without category when there is no debts category', async () => {
    const { db, data } = context();
    await db.query('update public.fin_categories set role = null where id = $1', [data.debts]);
    await movement(db, { type: 'debt_payment', amount: 70 });
    expect(rowOf(await summary(db), null)).toMatchObject({ name: 'Sin categoría', spent: 70 });
  });

  it('counts only the own share in the budget and all of it in the card', async () => {
    const { db, data } = context();
    await note(db, data.card, 0);
    await movement(db, { account_id: data.card, own_percent: 50 });
    expect((await summary(db)).spent).toBe(50);
    expect(await balanceOf(db, data.card)).toEqual({ DOP: 100 });
  });

  it('rounds the own share of each movement', async () => {
    const { db } = context();
    await movement(db, { amount: 0.05, own_percent: 50 });
    await movement(db, { amount: 0.05, own_percent: 50 });
    expect((await summary(db)).spent).toBe(0.06);
  });

  it('takes refunds off the month they arrive in', async () => {
    const { db, data } = context();
    await movement(db, { occurred_on: '2026-12-10', category_id: data.food });
    await movement(db, { type: 'refund', category_id: data.food, amount: 40 });
    const s = await summary(db);
    expect([s.spent, s.left, rowOf(s, data.food)!.spent]).toEqual([-40, 40, -40]);
    expect((await summary(db, '2026-12-01')).spent).toBe(100);
  });

  it('adds income apart, in pesos', async () => {
    const { db } = context();
    await movement(db, { type: 'income', amount: 500 });
    await movement(db, { type: 'income', amount: 2, currency: 'USD' });
    expect(await summary(db)).toMatchObject({ income: 620, spent: 0, left: 0 });
  });

  it('takes the movements from the first to the last day of the month', async () => {
    const { db } = context();
    for (const [occurred_on, amount] of [
      ['2026-12-31', 1],
      ['2027-01-01', 2],
      ['2027-01-31', 4],
      ['2027-02-01', 8],
    ] as const) {
      await movement(db, { occurred_on, amount });
      await movement(db, { occurred_on, amount, status: 'held' });
    }
    expect(await summary(db)).toMatchObject({ spent: 6, held: 2 });
  });

  it('puts a purchase late on the 31st in the month that ends', async () => {
    const { db } = context();
    await movement(db, { occurred_on: '2027-01-31', occurred_at: '2027-02-01T03:30:00Z' });
    expect((await summary(db)).spent).toBe(100);
    expect((await summary(db, '2027-02-01')).spent).toBe(0);
  });

  it('does not count held or discarded movements anywhere', async () => {
    const { db, data } = context();
    await note(db, data.card, 0);
    for (const status of ['held', 'discarded']) {
      await movement(db, { account_id: data.card, category_id: data.food, status });
      await movement(db, { account_id: data.card, type: 'income', status });
      // Not counted, so its missing rate does not matter either.
      await movement(db, { account_id: data.card, currency: 'USD', occurred_on: '2027-01-16', status });
    }
    await db.query('delete from public.fin_rates');
    expect(await summary(db)).toMatchObject({ spent: 0, income: 0, held: 3, missing_rate: false });
    expect(await balances(db)).toMatchObject([{ balance: 0, missing_rate: false }]);
  });

  it('does not count a card payment as spending', async () => {
    const { db, data } = context();
    await note(db, data.card, 200);
    await note(db, data.debit, 500);
    await movement(db, { type: 'own', account_id: data.debit, to_account_id: data.card, amount: 80 });
    expect((await summary(db)).spent).toBe(0);
    expect(await balanceOf(db, data.card)).toEqual({ DOP: 120 });
    expect(await balanceOf(db, data.debit)).toEqual({ DOP: 420 });
  });

  it('converts with the rate of the month unless it has its own', async () => {
    const { db } = context();
    await insert(db, 'fin_rates', { user_id: USER_A, month: '2027-02-01', usd_rate: 61 });
    await movement(db, { currency: 'USD', amount: 10 });
    expect((await summary(db)).spent).toBe(600);
    await movement(db, { currency: 'USD', amount: 10, usd_rate: 62 });
    expect((await summary(db)).spent).toBe(1220);
    await movement(db, { currency: 'USD', amount: 10, occurred_on: '2027-02-28' });
    expect(await summary(db, '2027-02-01')).toMatchObject({ spent: 610, usd_rate: 61 });
  });

  it('rounds each conversion, and shows the rate with all its decimals', async () => {
    const { db } = context();
    await db.query('update public.fin_rates set usd_rate = 60.1255');
    await movement(db, { currency: 'USD', amount: 0.01 });
    await movement(db, { currency: 'USD', amount: 0.01 });
    expect(await summary(db)).toMatchObject({ spent: 1.2, usd_rate: 60.1255 });
  });

  it('reports dollars without a rate instead of counting them as zero', async () => {
    const { db } = context();
    await db.query('delete from public.fin_rates');
    await movement(db, { amount: 30 });
    await movement(db, { currency: 'USD', amount: 5 });
    expect(await summary(db)).toMatchObject({ usd_rate: null, spent: 30, missing_rate: true });
  });

  it.each(['expense', 'refund', 'income', 'debt_payment'])('misses the rate of a %s', async (type) => {
    const { db } = context();
    await db.query('delete from public.fin_rates');
    await movement(db, { type, currency: 'USD' });
    expect(await summary(db)).toMatchObject({ spent: 0, income: 0, missing_rate: true });
  });

  it.each(['savings', 'own'])('needs no rate for %s, which is not summed', async (type) => {
    const { db } = context();
    await db.query('delete from public.fin_rates');
    await movement(db, { type, currency: 'USD' });
    expect((await summary(db)).missing_rate).toBe(false);
  });

  it.each([
    ['expense', 100, 0],
    ['refund', -100, 0],
    ['income', 0, 100],
    ['debt_payment', 100, 0],
    ['savings', 0, 0],
    ['own', 0, 0],
  ])('counts %s as %d spent and %d income', async (type, spent, income) => {
    const { db } = context();
    await movement(db, { type });
    expect(await summary(db)).toMatchObject({ spent, income });
  });

  it('shows an archived category only in months where it was used', async () => {
    const { db, data } = context();
    await budget(db, data.home, 300, '2026-11-01');
    await budget(db, data.home, 0);
    await movement(db, { category_id: data.food, occurred_on: '2026-12-05' });
    await db.query('update public.fin_categories set archived_at = $1 where id = any ($2)', [
      SANTO_DOMINGO_NOON,
      `{${data.food},${data.home}}`,
    ]);
    const names = async (month: string) => (await summary(db, month)).categories.map((c) => c.name);
    expect(await names('2027-01-01')).toEqual(['Deudas']);
    // Hogar had budget and no spending; Comida had spending and no budget.
    expect(await names('2026-12-01')).toEqual(['Comida', 'Hogar', 'Deudas']);
    const december = await summary(db, '2026-12-01');
    expect(rowOf(december, data.food)).toMatchObject({ archived: true, budget: 0, spent: 100 });
    expect(december).toMatchObject({ budget: 300, spent: 100, left: 200 });
  });

  it.each(['2027-01-02', 'infinity', null])('refuses %s as a month', async (month) => {
    await fails(context().db, a, 'select public.fin_month_summary($1)', [month], 'P0001', 'invalid_month');
  });
});

describe('balances', () => {
  it('give the account, currency, amount and time written', async () => {
    const { db, data } = context();
    await note(db, data.card, 100, 'DOP', { noted_at: SANTO_DOMINGO_NOON });
    const [row] = await balances(db);
    expect(row).toEqual({
      account_id: data.card,
      currency: 'DOP',
      balance: 100,
      noted_at: expect.any(String),
      missing_rate: false,
    });
    expect(new Date(row!.noted_at).toISOString()).toBe('2027-01-20T16:00:00.000Z');
  });

  it('has no row for an account without a written balance', async () => {
    const { db, data } = context();
    await movement(db, { account_id: data.card });
    expect(await balances(db)).toEqual([]);
  });

  it('starts from the last one written', async () => {
    const { db, data } = context();
    await note(db, data.card, 100);
    await note(db, data.card, 900, 'DOP', { noted_at: '2027-01-18T12:00:00-04:00' });
    await movement(db, { account_id: data.card });
    expect(await balanceOf(db, data.card)).toEqual({ DOP: 900 });
  });

  // [type, on a card, on another account]; written 1000, movement of 100.
  it.each([
    ['expense', 1100, 900],
    ['refund', 900, 1100],
    ['income', 900, 1100],
    ['debt_payment', 1100, 900],
    ['savings', 1100, 900],
    ['own', 1100, 900],
  ])('applies %s from the account: card %d, other %d', async (type, onCard, onDebit) => {
    const { db, data } = context();
    await note(db, data.card, 1000);
    await note(db, data.debit, 1000);
    await movement(db, { type, account_id: data.card });
    await movement(db, { type, account_id: data.debit });
    expect(await balanceOf(db, data.card)).toEqual({ DOP: onCard });
    expect(await balanceOf(db, data.debit)).toEqual({ DOP: onDebit });
  });

  it.each(['savings', 'own'])('adds %s to the account it goes to', async (type) => {
    const { db, data } = context();
    await note(db, data.card, 1000);
    await note(db, data.debit, 1000);
    await movement(db, { type, to_account_id: data.card });
    await movement(db, { type, to_account_id: data.debit });
    expect(await balanceOf(db, data.card)).toEqual({ DOP: 900 });
    expect(await balanceOf(db, data.debit)).toEqual({ DOP: 1100 });
  });

  it('keeps two balances on a card with a dollar line', async () => {
    const { db } = context();
    const card = await account(db, USER_A, 'credit', true);
    await note(db, card, 100);
    await note(db, card, 10, 'USD');
    await movement(db, { account_id: card, currency: 'USD', amount: 5 });
    expect(await balanceOf(db, card)).toEqual({ DOP: 100, USD: 15 });
    await movement(db, { account_id: card, amount: 20 });
    expect(await balanceOf(db, card)).toEqual({ DOP: 120, USD: 15 });
  });

  it('gives no dollar row before a dollar balance is written', async () => {
    const { db } = context();
    const card = await account(db, USER_A, 'credit', true);
    await note(db, card, 100);
    await movement(db, { account_id: card, currency: 'USD' });
    expect(await balanceOf(db, card)).toEqual({ DOP: 100 });
  });

  it.each([
    ['pesos', 'DOP', 100, { DOP: 900, USD: 50 }, { DOP: 4900 }],
    // The debit account has no dollars: they leave it in pesos, at the rate.
    ['dollars', 'USD', 10, { DOP: 1000, USD: 40 }, { DOP: 4400 }],
  ])('pays a card with a dollar line in %s from a debit account', async (_name, currency, amount, onCard, onDebit) => {
    const { db, data } = context();
    const card = await account(db, USER_A, 'credit', true);
    await note(db, card, 1000);
    await note(db, card, 50, 'USD');
    await note(db, data.debit, 5000);
    await movement(db, { type: 'own', account_id: data.debit, to_account_id: card, currency, amount });
    expect(await balanceOf(db, card)).toEqual(onCard);
    expect(await balanceOf(db, data.debit)).toEqual(onDebit);
  });

  it('adds dollars in pesos to a card without a dollar line', async () => {
    const { db, data } = context();
    await note(db, data.card, 100);
    await movement(db, { account_id: data.card, currency: 'USD', amount: 5 });
    expect(await balanceOf(db, data.card)).toEqual({ DOP: 400 });
  });

  it('adds dollars in pesos to other accounts, with their own rate if they have one', async () => {
    const { db, data } = context();
    await note(db, data.debit, 1000);
    await movement(db, { account_id: data.debit, currency: 'USD', amount: 5, usd_rate: 62 });
    expect(await balanceOf(db, data.debit)).toEqual({ DOP: 690 });
  });

  it('drops the dollar balance of a card that lost its line', async () => {
    const { db, data } = context();
    await note(db, data.card, 100);
    await note(db, data.card, 10, 'USD');
    await movement(db, { account_id: data.card, currency: 'USD', amount: 5 });
    expect(await balanceOf(db, data.card)).toEqual({ DOP: 400 });
  });

  it('moves dollar movements into the peso balance while the card has no line', async () => {
    const { db } = context();
    const card = await account(db, USER_A, 'credit', true);
    await note(db, card, 100);
    await note(db, card, 10, 'USD');
    await movement(db, { account_id: card, currency: 'USD', amount: 5 });
    const line = (on: boolean) => db.query('update public.fin_accounts set has_usd_line = $2 where id = $1', [card, on]);
    expect(await balanceOf(db, card)).toEqual({ DOP: 100, USD: 15 });
    await line(false);
    expect(await balanceOf(db, card)).toEqual({ DOP: 400 });
    await line(true);
    expect(await balanceOf(db, card)).toEqual({ DOP: 100, USD: 15 });
  });

  it('flags only the rows that miss a rate', async () => {
    const { db, data } = context();
    await db.query('delete from public.fin_rates');
    await note(db, data.card, 100);
    await note(db, data.debit, 100);
    await movement(db, { account_id: data.card, currency: 'USD' });
    await movement(db, { account_id: data.card, amount: 1 });
    const rows = await balances(db);
    expect(Object.fromEntries(rows.map((r) => [r.account_id, [r.balance, r.missing_rate]]))).toEqual({
      [data.card]: [101, true],
      [data.debit]: [100, false],
    });
  });

  it('counts from the moment the balance was written', async () => {
    const { db, data } = context();
    await note(db, data.card, 0, 'DOP', { noted_at: SANTO_DOMINGO_NOON });
    const at = (time: string) => ({
      account_id: data.card,
      occurred_on: '2027-01-20',
      occurred_at: `2027-01-20T${time}:00-04:00`,
    });
    await movement(db, { ...at('11:59'), amount: 1 });
    await movement(db, { ...at('12:00'), amount: 2 });
    await movement(db, { ...at('12:01'), amount: 4 });
    expect(await balanceOf(db, data.card)).toEqual({ DOP: 4 });
  });

  it('takes a movement without time on that same day as included', async () => {
    const { db, data } = context();
    // Already the 21st in UTC, still the 20th in Santo Domingo.
    await note(db, data.card, 0, 'DOP', { noted_at: '2027-01-21T02:00:00Z' });
    await movement(db, { account_id: data.card, occurred_on: '2027-01-20', amount: 1 });
    await movement(db, { account_id: data.card, occurred_on: '2027-01-21', amount: 2 });
    expect(await balanceOf(db, data.card)).toEqual({ DOP: 2 });
  });

  it('keeps giving the balance of an archived account', async () => {
    const { db, data } = context();
    await note(db, data.card, 100);
    await db.query('update public.fin_accounts set archived_at = $1 where id = $2', [SANTO_DOMINGO_NOON, data.card]);
    expect(await balanceOf(db, data.card)).toEqual({ DOP: 100 });
  });
});

describe('another account', () => {
  it('gives nothing of another account', async () => {
    const { db, data } = context();
    const food = await category(db, USER_B, 'Ajena', 1);
    const debts = await category(db, USER_B, 'Deudas ajenas', 2, 'debts');
    const card = await account(db, USER_B, 'credit');
    await budget(db, food, 999, '2027-01-01', USER_B);
    await note(db, card, 999, 'DOP', { user_id: USER_B });
    for (const over of [
      {},
      { category_id: food, account_id: card },
      { type: 'debt_payment' },
      { type: 'income' },
      { status: 'held' },
      { currency: 'USD' },
    ]) {
      await movement(db, { user_id: USER_B, amount: 7, ...over });
    }
    await note(db, data.card, 100);
    await movement(db, { type: 'debt_payment', account_id: data.card, amount: 20 });

    const mine = await summary(db);
    expect(mine).toMatchObject({ budget: 0, spent: 20, income: 0, held: 0, missing_rate: false });
    expect(mine.categories.map((c) => c.id)).toEqual([data.food, data.home, data.debts]);
    expect(rowOf(mine, data.debts)!.spent).toBe(20);
    expect(await balances(db)).toMatchObject([{ account_id: data.card, balance: 120 }]);

    // B has no rate, and the one of A does not serve.
    const theirs = await summary(db, '2027-01-01', b);
    expect(theirs).toMatchObject({ usd_rate: null, budget: 999, spent: 21, income: 7, held: 1, missing_rate: true });
    expect(theirs.categories.map((c) => c.id)).toEqual([food, debts, null]);
    expect(await balances(db, b)).toMatchObject([{ account_id: card, balance: 1006 }]);
  });

  it('ignores a movement of another account even if it pointed at one of the caller', async () => {
    const { db, data } = context();
    await note(db, data.card, 100);
    // The foreign keys forbid such a row: they are off only to show the functions do not lean on them.
    await db.exec('set local session_replication_role = replica');
    await movement(db, { user_id: USER_B, account_id: data.card });
    await db.exec('set local session_replication_role = origin');
    expect(await balanceOf(db, data.card)).toEqual({ DOP: 100 });
  });
});

describe('the movements table', () => {
  it.each([
    ['an unknown type', { type: 'loan' }],
    ['a long merchant', { merchant: 'x'.repeat(121) }],
    ['a zero amount', { amount: 0 }],
    ['an amount that is not a number', { amount: 'NaN' }],
    ['another currency', { currency: 'EUR' }],
    ['a zero rate', { currency: 'USD', usd_rate: 0 }],
    ['a rate that is not a number', { currency: 'USD', usd_rate: 'NaN' }],
    ['a rate on pesos', { usd_rate: 60 }],
    ['a share over 100', { own_percent: 101 }],
    ['a negative share', { own_percent: -1 }],
    ['a share of an income', { type: 'income', own_percent: 50 }],
    ['an unknown status', { status: 'pending' }],
    ['an unknown source', { source: 'bank' }],
    ['a long note', { note: 'x'.repeat(501) }],
    ['a time of another day', { occurred_at: '2027-01-16T12:00:00Z' }],
    ['a time of the next day in Santo Domingo', { occurred_at: '2027-01-16T04:00:00Z' }],
  ])('refuses %s', async (_name, over) => {
    await expect(movement(context().db, over)).rejects.toMatchObject({ code: '23514' });
  });

  it.each(['income', 'savings', 'own'])('refuses a category on %s', async (type) => {
    const { db, data } = context();
    await expect(movement(db, { type, category_id: data.food })).rejects.toMatchObject({ code: '23514' });
  });

  it.each(['expense', 'refund', 'income', 'debt_payment'])('refuses a destination on %s', async (type) => {
    const { db, data } = context();
    await expect(movement(db, { type, to_account_id: data.card })).rejects.toMatchObject({ code: '23514' });
  });

  it('refuses a transfer to the same account', async () => {
    const { db, data } = context();
    await expect(
      movement(db, { type: 'own', account_id: data.card, to_account_id: data.card }),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it.each(['category_id', 'account_id', 'to_account_id'])('refuses a %s of another account', async (column) => {
    const { db, data } = context();
    const over = { user_id: USER_B, type: column === 'to_account_id' ? 'own' : 'expense' };
    await expect(
      movement(db, { ...over, [column]: column === 'category_id' ? data.food : data.card }),
    ).rejects.toMatchObject({ code: '23503' });
  });
});
