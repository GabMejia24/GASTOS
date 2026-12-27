import type { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { fails, insert, run, today, useDb, USER_A, USER_B } from './helpers';

interface Seed {
  food: string;
  home: string;
  debts: string;
  fun: string;
  card: string;
}

const category = (db: PGlite, user: string, name: string, position: number, role: string | null = null) =>
  insert(db, 'fin_categories', { user_id: user, name, icon: 'casa', position, role });

const context = useDb<Seed>(async (db) => {
  await db.query('insert into auth.users (id) values ($1), ($2)', [USER_A, USER_B]);
  // No test depends on the real date.
  await today(db, '2027-01-20');
  await insert(db, 'fin_rates', { user_id: USER_A, month: '2027-01-01', usd_rate: 60 });
  return {
    food: await category(db, USER_A, 'Comida', 1),
    home: await category(db, USER_A, 'Hogar', 2),
    debts: await category(db, USER_A, 'Deudas', 3, 'debts'),
    fun: await category(db, USER_A, 'Ocio', 4),
    card: await insert(db, 'fin_accounts', { user_id: USER_A, name: 'Tarjeta', kind: 'credit' }),
  };
});
const a = { user: USER_A };
const b = { user: USER_B };

interface Row {
  id: string;
  occurred_on: string;
  occurred_at: string | null;
  type: string;
  merchant: string;
  amount: number;
  currency: string;
  usd_rate: number | null;
  pesos: number | null;
  own_percent: number;
  own_pesos: number | null;
  account_id: string | null;
  status: string;
  source: string;
  estimated: boolean;
  note: string;
}

interface Comparison {
  month: string;
  previous: string;
  through_day: number | null;
  current_total: number;
  previous_total: number;
  previous_full_total: number;
  missing_rate: boolean;
  categories: { id: string | null; name: string; icon: string; archived: boolean; current: number; previous: number }[];
}

interface Top {
  total_positive: number;
  refunds: number;
  others: number;
  others_count: number;
  top: { id: string | null; name: string; icon: string; spent: number }[];
}

interface Summary {
  spent: number;
  categories: { id: string | null; spent: number }[];
}

async function value<T>(db: PGlite, actor: typeof a, call: string, params: unknown[]): Promise<T> {
  const { rows } = await run<{ v: T }>(db, actor, `select public.${call} as v`, params);
  return rows[0]!.v;
}

const list = (db: PGlite, id: string | null, month = '2027-01-01', actor = a) =>
  value<Row[]>(db, actor, 'fin_category_movements($1, $2)', [month, id]);
const compare = (db: PGlite, month = '2027-01-01', actor = a) =>
  value<Comparison>(db, actor, 'fin_month_comparison($1)', [month]);
const rank = (db: PGlite, top = 5, month = '2027-01-01', actor = a) =>
  value<Top>(db, actor, 'fin_month_top($1, $2)', [month, top]);
const summary = (db: PGlite, month = '2027-01-01', actor = a) =>
  value<Summary>(db, actor, 'fin_month_summary($1)', [month]);

const movement = (db: PGlite, over: Record<string, unknown> = {}) =>
  insert(db, 'fin_movements', {
    user_id: USER_A,
    occurred_on: '2027-01-15',
    type: 'expense',
    amount: 100,
    currency: 'DOP',
    ...over,
  });

const amounts = (rows: Row[]) => rows.map((r) => r.amount);
const archive = (db: PGlite, id: string) =>
  db.query("update public.fin_categories set archived_at = '2027-01-19T12:00:00Z' where id = $1", [id]);
const sum = (values: number[]) => Math.round(values.reduce((x, y) => x + y, 0) * 100) / 100;

/** Every kind of movement, in two months. */
async function varied(db: PGlite, data: Seed) {
  for (const occurred_on of ['2026-12-05', '2027-01-15']) {
    const add = (over: Record<string, unknown>) => movement(db, { occurred_on, ...over });
    await add({ category_id: data.food, amount: 1000.5, account_id: data.card });
    await add({ category_id: data.food, amount: 0.05, own_percent: 50 });
    await add({ category_id: data.food, amount: 0.05, own_percent: 50 });
    await add({ category_id: data.food, amount: 90, own_percent: 33 });
    await add({ category_id: data.food, amount: 10.01, currency: 'USD', usd_rate: 62.1234 });
    await add({ category_id: data.food, amount: 3.33, currency: 'USD', own_percent: 50 });
    await add({ category_id: data.food, type: 'refund', amount: 40 });
    await add({ category_id: data.home, type: 'refund', amount: 25.25, own_percent: 50 });
    await add({ type: 'debt_payment', amount: 500 });
    await add({ category_id: data.home, type: 'debt_payment', amount: 80 });
    await add({ category_id: data.fun, amount: 70 });
    await add({ amount: 12.34 });
    await add({ type: 'refund', currency: 'USD', amount: 0.1 });
    for (const type of ['income', 'savings', 'own']) await add({ type, amount: 999 });
    for (const status of ['held', 'discarded']) await add({ category_id: data.food, amount: 7777, status });
  }
  await archive(db, data.fun);
}

/** The three functions say what the summary says, month by month. */
async function expectAgreement(db: PGlite) {
  const comparison = await compare(db);
  for (const [month, total, key] of [
    ['2027-01-01', comparison.current_total, 'current'],
    ['2026-12-01', comparison.previous_full_total, null],
  ] as const) {
    const s = await summary(db, month);
    expect(total).toBe(s.spent);
    for (const c of s.categories) {
      const counted = (await list(db, c.id, month)).filter((r) => r.status === 'counted');
      expect(sum(counted.map((r) => r.own_pesos ?? 0))).toBe(c.spent);
      if (key) expect(comparison.categories.find((x) => x.id === c.id)?.current ?? 0).toBe(c.spent);
    }
    const t = await rank(db, 2, month);
    expect(sum([t.total_positive, t.refunds])).toBe(s.spent);
    expect(sum([t.others, ...t.top.map((x) => x.spent)])).toBe(t.total_positive);
  }
  const whole = await compare(db, '2026-12-01');
  expect(whole.current_total).toBe((await summary(db, '2026-12-01')).spent);
}

describe('the movements of a category', () => {
  it('lists what a category spent, newest first', async () => {
    const { db, data } = context();
    const first = await movement(db, {
      category_id: data.food,
      occurred_on: '2027-01-10',
      occurred_at: '2027-01-10T09:30:00-04:00',
      merchant: 'Colmado Uno',
      amount: 200,
      own_percent: 50,
      account_id: data.card,
      source: 'email',
      estimated: true,
      note: 'cena',
    });
    await movement(db, { category_id: data.food, occurred_on: '2027-01-12', amount: 2 });
    await movement(db, { category_id: data.home, amount: 3 });
    await movement(db, { category_id: data.food, occurred_on: '2026-12-31', amount: 4 });
    await movement(db, { category_id: data.food, occurred_on: '2027-02-01', amount: 5 });
    const rows = await list(db, data.food);
    expect(amounts(rows)).toEqual([2, 200]);
    expect(rows[1]).toEqual({
      id: first,
      occurred_on: '2027-01-10',
      occurred_at: expect.any(String),
      type: 'expense',
      merchant: 'Colmado Uno',
      amount: 200,
      currency: 'DOP',
      usd_rate: null,
      pesos: 200,
      own_percent: 50,
      own_pesos: 100,
      account_id: data.card,
      status: 'counted',
      source: 'email',
      estimated: true,
      note: 'cena',
    });
    expect(new Date(rows[1]!.occurred_at!).toISOString()).toBe('2027-01-10T13:30:00.000Z');
  });

  it('keeps a time that is not known as null, last in its day', async () => {
    const { db, data } = context();
    const add = (amount: number, over: Record<string, unknown>) =>
      movement(db, { category_id: data.food, amount, ...over });
    const at = (time: string) => ({ occurred_at: `2027-01-15T${time}:00-04:00` });
    await add(1, { created_at: '2027-01-15T01:00:00Z' });
    await add(2, at('08:00'));
    await add(3, at('22:00'));
    await add(4, { created_at: '2027-01-16T01:00:00Z' });
    await add(5, { ...at('08:00'), created_at: '2030-01-01T00:00:00Z' });
    await add(6, { occurred_on: '2027-01-16' });
    const rows = await list(db, data.food);
    expect(amounts(rows)).toEqual([6, 3, 5, 2, 4, 1]);
    expect(rows.at(-1)!.occurred_at).toBeNull();
  });

  it('adds up to the same as the month summary, for every category', async () => {
    const { db, data } = context();
    await varied(db, data);
    await expectAgreement(db);
  });

  it('adds up to the same without any rate', async () => {
    const { db, data } = context();
    await varied(db, data);
    await db.query('delete from public.fin_rates');
    await expectAgreement(db);
  });

  it('adds up to the same with a rate that changes by month', async () => {
    const { db, data } = context();
    await insert(db, 'fin_rates', { user_id: USER_A, month: '2026-12-01', usd_rate: 58.4567 });
    await varied(db, data);
    await expectAgreement(db);
  });

  it('puts a debt payment without category under debts', async () => {
    const { db, data } = context();
    await movement(db, { type: 'debt_payment', amount: 70 });
    await movement(db, { type: 'debt_payment', category_id: data.home, amount: 30 });
    expect(amounts(await list(db, data.debts))).toEqual([70]);
    expect(amounts(await list(db, data.home))).toEqual([30]);
    expect(await list(db, null)).toEqual([]);
  });

  it('gathers what has no category', async () => {
    const { db, data } = context();
    await movement(db, { amount: 50 });
    await movement(db, { type: 'refund', amount: 20, occurred_on: '2027-01-14' });
    await movement(db, { category_id: data.food });
    for (const type of ['income', 'savings', 'own']) await movement(db, { type });
    const rows = await list(db, null);
    expect(rows.map((r) => [r.type, r.own_pesos])).toEqual([
      ['expense', 50],
      ['refund', -20],
    ]);
  });

  it('keeps a debt payment here when there is no debts category', async () => {
    const { db, data } = context();
    await db.query('update public.fin_categories set role = null where id = $1', [data.debts]);
    await movement(db, { type: 'debt_payment', amount: 70 });
    expect(amounts(await list(db, null))).toEqual([70]);
  });

  it('shows held movements and hides discarded ones', async () => {
    const { db, data } = context();
    await movement(db, { category_id: data.food, amount: 1, status: 'held' });
    await movement(db, { category_id: data.food, amount: 2, status: 'discarded' });
    expect(await list(db, data.food)).toMatchObject([{ amount: 1, status: 'held', own_pesos: 1 }]);
  });

  it('says the rate used, and nothing without one', async () => {
    const { db, data } = context();
    const usd = { category_id: data.food, currency: 'USD', amount: 10 };
    await movement(db, { ...usd, usd_rate: 62.1234, own_percent: 50 });
    await movement(db, { ...usd, occurred_on: '2027-01-14' });
    expect(await list(db, data.food)).toMatchObject([
      { usd_rate: 62.1234, pesos: 621.23, own_pesos: 310.62 },
      { usd_rate: 60, pesos: 600, own_pesos: 600 },
    ]);
    await db.query('delete from public.fin_rates');
    expect(await list(db, data.food)).toMatchObject([
      { usd_rate: 62.1234, pesos: 621.23 },
      { usd_rate: null, pesos: null, own_pesos: null },
    ]);
  });

  it('is an empty list for a category with nothing', async () => {
    const { db, data } = context();
    expect(await list(db, data.food)).toEqual([]);
  });

  it('serves an archived category', async () => {
    const { db, data } = context();
    await movement(db, { category_id: data.fun });
    await archive(db, data.fun);
    expect(amounts(await list(db, data.fun))).toEqual([100]);
  });
});

describe('the comparison of months', () => {
  const on = (db: PGlite, occurred_on: string, amount: number, over: Record<string, unknown> = {}) =>
    movement(db, { occurred_on, amount, ...over });

  it('compares the month in progress up to the same day', async () => {
    const { db, data } = context();
    await on(db, '2026-11-30', 1000);
    await on(db, '2026-12-01', 1, { category_id: data.home });
    await on(db, '2026-12-20', 2, { category_id: data.home });
    await on(db, '2026-12-21', 4, { category_id: data.fun });
    await on(db, '2027-01-01', 8, { category_id: data.food });
    await on(db, '2027-01-31', 16);
    await archive(db, data.home);
    const row = (id: string | null, name: string, current: number, previous: number) => ({
      id,
      name,
      icon: id === null ? 'estrella' : 'casa',
      archived: id === data.home,
      current,
      previous,
    });
    expect(await compare(db)).toEqual({
      month: '2027-01-01',
      previous: '2026-12-01',
      through_day: 20,
      current_total: 24,
      previous_total: 3,
      previous_full_total: 7,
      missing_rate: false,
      categories: [row(data.food, 'Comida', 8, 0), row(data.home, 'Hogar', 0, 3), row(null, 'Sin categoría', 16, 0)],
    });
  });

  it('compares whole months once the month is over', async () => {
    const { db } = context();
    await on(db, '2026-11-30', 1);
    await on(db, '2026-12-31', 2);
    expect(await compare(db, '2026-12-01')).toMatchObject({
      through_day: null,
      current_total: 2,
      previous_total: 1,
      previous_full_total: 1,
    });
  });

  it('compares whole months for a month still to come', async () => {
    const { db } = context();
    await on(db, '2027-01-31', 2);
    expect(await compare(db, '2027-02-01')).toMatchObject({
      through_day: null,
      current_total: 0,
      previous_total: 2,
      previous_full_total: 2,
    });
  });

  it.each([
    ['the last day', '2027-03-31', 31, 3],
    ['a day February does not have', '2027-03-30', 30, 3],
    ['the last day of February', '2027-03-28', 28, 3],
    ['the day before it', '2027-03-27', 27, 1],
  ])('compares with the whole previous month on %s', async (_name, date, through_day, previous_total) => {
    const { db } = context();
    await today(db, date);
    await on(db, '2027-02-27', 1);
    await on(db, '2027-02-28', 2);
    await on(db, '2027-03-01', 4);
    expect(await compare(db, '2027-03-01')).toMatchObject({
      through_day,
      current_total: 4,
      previous_total,
      previous_full_total: 3,
    });
  });

  it('compares with the whole previous month on the last day of a shorter month', async () => {
    const { db } = context();
    await today(db, '2027-04-30');
    await on(db, '2027-03-31', 5);
    expect(await compare(db, '2027-04-01')).toMatchObject({ through_day: 30, previous_total: 5 });
  });

  it('takes today from Santo Domingo', async () => {
    const { db } = context();
    // Already February in UTC.
    await db.exec(`create or replace function public.fin_now() returns timestamptz
      language sql stable set search_path = '' as $$ select '2027-02-01T03:00:00Z'::timestamptz $$`);
    await db.exec("set local timezone = 'Asia/Tokyo'");
    expect(await compare(db)).toMatchObject({ through_day: 31 });
  });

  it('flags a missing rate in either period compared', async () => {
    const { db } = context();
    await db.query('delete from public.fin_rates');
    await on(db, '2026-12-25', 1, { currency: 'USD' });
    expect((await compare(db)).missing_rate).toBe(false);
    await on(db, '2026-12-05', 1, { currency: 'USD' });
    expect(await compare(db)).toMatchObject({ missing_rate: true, previous_total: 0, categories: [] });
    expect((await compare(db, '2027-02-01')).missing_rate).toBe(false);
    await on(db, '2027-01-05', 1, { currency: 'USD', status: 'held' });
    expect((await compare(db, '2027-02-01')).missing_rate).toBe(false);
    await on(db, '2027-01-05', 1, { currency: 'USD' });
    expect((await compare(db, '2027-02-01')).missing_rate).toBe(true);
  });

  it('keeps a category whose spending is negative, and drops one that nets to zero', async () => {
    const { db, data } = context();
    await on(db, '2027-01-02', 10, { category_id: data.food, type: 'refund' });
    await on(db, '2027-01-02', 10, { category_id: data.home });
    await on(db, '2027-01-03', 10, { category_id: data.home, type: 'refund' });
    expect((await compare(db)).categories.map((c) => [c.name, c.current])).toEqual([['Comida', -10]]);
  });
});

describe('the top of the month', () => {
  it('ranks the month and gathers the rest, with refunds apart', async () => {
    const { db, data } = context();
    await movement(db, { category_id: data.food, amount: 100 });
    await movement(db, { category_id: data.home, amount: 300 });
    await movement(db, { type: 'debt_payment', amount: 100 });
    await movement(db, { type: 'refund', category_id: data.fun, amount: 40.5 });
    await movement(db, { amount: 100 });
    const row = (id: string | null, name: string, spent: number) => ({
      id,
      name,
      icon: id === null ? 'estrella' : 'casa',
      spent,
    });
    // Comida, Deudas and Sin categoría tie: by position, the one without category last.
    expect(await rank(db, 2)).toEqual({
      total_positive: 600,
      refunds: -40.5,
      others: 200,
      others_count: 2,
      top: [row(data.home, 'Hogar', 300), row(data.food, 'Comida', 100)],
    });
    expect((await rank(db, 20)).top.map((t) => t.name)).toEqual(['Hogar', 'Comida', 'Deudas', 'Sin categoría']);
  });

  it('is all zeros for a month without anything', async () => {
    const { db } = context();
    expect(await rank(db)).toEqual({ total_positive: 0, refunds: 0, others: 0, others_count: 0, top: [] });
    expect(await compare(db)).toMatchObject({ current_total: 0, previous_total: 0, categories: [] });
  });

  it.each([0, 21, -1, null])('refuses %s as the size', async (top) => {
    const sql = 'select public.fin_month_top($1, $2)';
    await fails(context().db, a, sql, ['2027-01-01', top], 'P0001', 'invalid_amount');
  });
});

describe('who and when', () => {
  it.each(['2027-01-02', 'infinity', null])('refuses %s as a month', async (month) => {
    const { db } = context();
    for (const call of ['fin_category_movements($1, null)', 'fin_month_comparison($1)', 'fin_month_top($1, 5)']) {
      await fails(db, a, `select public.${call}`, [month], 'P0001', 'invalid_month');
    }
  });

  it('refuses another user category, and shows nothing of theirs', async () => {
    const { db, data } = context();
    const theirs = await category(db, USER_B, 'Ajena', 1);
    const sql = 'select public.fin_category_movements($1, $2)';
    await movement(db, { user_id: USER_B, category_id: theirs });
    await movement(db, { user_id: USER_B });
    await movement(db, { user_id: USER_B, type: 'debt_payment' });
    // The foreign keys forbid such a row: they are off only to show the functions do not lean on them.
    await db.exec('set local session_replication_role = replica');
    await movement(db, { user_id: USER_B, category_id: data.food });
    await db.exec('set local session_replication_role = origin');

    await fails(db, a, sql, ['2027-01-01', theirs], 'P0001', 'not_found');
    await fails(db, a, sql, ['2027-01-01', USER_B], 'P0001', 'not_found');
    await fails(db, b, sql, ['2027-01-01', data.food], 'P0001', 'not_found');
    for (const id of [null, data.food, data.debts]) expect(await list(db, id)).toEqual([]);
    expect(await compare(db)).toMatchObject({ current_total: 0, categories: [] });
    expect(await rank(db)).toMatchObject({ total_positive: 0, top: [] });
    expect((await rank(db, 5, '2027-01-01', b)).total_positive).toBe(400);
  });
});
