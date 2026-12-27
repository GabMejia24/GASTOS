import type { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { addMonths } from '../../src/finance/months.ts';
import { rateReach } from '../../src/finance/rateReach.ts';
import { fails, run, today, useDb, USER_A, USER_B } from './helpers';

const context = useDb(async (db) => {
  await db.query('insert into auth.users (id) values ($1), ($2)', [USER_A, USER_B]);
  // No test depends on the real date.
  await today(db, '2027-01-15');
});
const a = { user: USER_A };

/** Calls a function as account A and returns what it gives back. */
async function call<T = string>(db: PGlite, expression: string, params: unknown[] = []): Promise<T> {
  const { rows } = await run<{ v: T }>(db, a, `select public.${expression} as v`, params);
  return rows[0]!.v;
}

async function all<R = Record<string, unknown>>(db: PGlite, sql: string, params: unknown[] = []): Promise<R[]> {
  return (await db.query<R>(sql, params)).rows;
}

const SAVE_ACCOUNT = 'fin_save_account($1, $2, $3, $4, $5::text[], $6, $7, $8, $9, $10, $11)';

interface Account {
  id: string | null;
  name: string;
  bank: string;
  kind: string;
  endings: string[] | null;
  usd: boolean;
  limitDop: string | null;
  limitUsd: string | null;
  closing: number | null;
  payment: number | null;
  note: string;
}

const accountParams = (over: Partial<Account> = {}) => {
  const v: Account = {
    id: null,
    name: 'Tarjeta',
    bank: 'Banco Uno',
    kind: 'credit',
    endings: ['1111'],
    usd: false,
    limitDop: null,
    limitUsd: null,
    closing: null,
    payment: null,
    note: '',
    ...over,
  };
  return [v.id, v.name, v.bank, v.kind, v.endings, v.usd, v.limitDop, v.limitUsd, v.closing, v.payment, v.note];
};

const saveAccount = (db: PGlite, over: Partial<Account> = {}) => call(db, SAVE_ACCOUNT, accountParams(over));

const refusesAccount = (db: PGlite, over: Partial<Account>, message: string, code = 'P0001') =>
  fails(db, a, `select public.${SAVE_ACCOUNT}`, accountParams(over), code, message);

const endingsOf = async (db: PGlite, account: string) =>
  (
    await all<{ ending: string }>(
      db,
      'select ending from public.fin_account_endings where account_id = $1 order by 1',
      [account],
    )
  ).map((row) => row.ending);

const newCategory = (db: PGlite, name = 'Mascota') => call(db, 'fin_save_category(null, $1, $2)', [name, 'casa']);

const setBudget = (db: PGlite, category: string, month: string, amount: number) =>
  call(db, 'fin_set_budget($1, $2, $3)', [category, month, amount]);

/** The internal reading functions, as the owner. */
async function budgets(db: PGlite, category: string, ...months: string[]): Promise<number[]> {
  const out: number[] = [];
  for (const month of months) {
    const [row] = await all<{ v: string }>(db, 'select public.fin_budget_for($1, $2) as v', [category, month]);
    out.push(Number(row!.v));
  }
  return out;
}

const setRate = (db: PGlite, month: string, rate: number) => call(db, 'fin_set_rate($1, $2)', [month, rate]);

async function rates(db: PGlite, ...months: string[]): Promise<(number | null)[]> {
  const out: (number | null)[] = [];
  for (const month of months) {
    const [row] = await all<{ v: string | null }>(db, 'select public.fin_rate_for($1, $2) as v', [USER_A, month]);
    out.push(row!.v === null ? null : Number(row!.v));
  }
  return out;
}

describe('the month', () => {
  it('is the one of Santo Domingo', async () => {
    const { db } = context();
    const [row] = await all(
      db,
      `select public.fin_month('2027-02-01T03:30:00Z')::text as late,
              public.fin_month('2027-02-01T04:00:00Z')::text as next`,
    );
    expect(row).toEqual({ late: '2027-01-01', next: '2027-02-01' });
  });
});

describe('categories', () => {
  it('starts once with nine categories, one of them for debts', async () => {
    const { db } = context();
    await call(db, 'fin_start()');
    await call(db, 'fin_start()');
    const rows = await all(
      db,
      'select name, icon, role, position from public.fin_categories where user_id = $1 order by position',
      [USER_A],
    );
    expect(rows).toEqual(
      [
        ['Comida', 'cubiertos'],
        ['Hogar', 'casa'],
        ['Transporte', 'maletin'],
        ['Suscripciones', 'calendario'],
        ['Ocio', 'entrada'],
        ['Compras', 'caja'],
        ['Vida social', 'personas'],
        ['Comisiones', 'banco'],
        ['Deudas', 'recibo'],
      ].map(([name, icon], i) => ({ name, icon, role: name === 'Deudas' ? 'debts' : null, position: i + 1 })),
    );
  });

  it('adds a category at the end with its name trimmed, and edits it in place', async () => {
    const { db } = context();
    await call(db, 'fin_start()');
    const id = await newCategory(db, '  Mascota  ');
    await call(db, 'fin_save_category($1, $2, $3)', [id, ' Perro ', 'caja']);
    expect(await all(db, 'select name, icon, position from public.fin_categories where id = $1', [id])).toEqual([
      { name: 'Perro', icon: 'caja', position: 10 },
    ]);
  });

  it('refuses the name of another active category', async () => {
    const { db } = context();
    await newCategory(db, 'Mascota');
    await fails(db, a, "select public.fin_save_category(null, ' MASCOTA ', 'casa')", [], '23505', 'unique');
  });

  it('does not restore a category whose name was reused', async () => {
    const { db } = context();
    const old = await newCategory(db, 'Mascota');
    await call(db, 'fin_archive_category($1, true)', [old]);
    await newCategory(db, 'mascota');
    await fails(db, a, 'select public.fin_archive_category($1, false)', [old], '23505', 'unique');
  });

  it('will not archive the debts category', async () => {
    const { db } = context();
    await call(db, 'fin_start()');
    const [debts] = await all<{ id: string }>(db, "select id from public.fin_categories where role = 'debts'");
    await fails(db, a, 'select public.fin_archive_category($1, true)', [debts!.id], 'P0001', 'category_required');
    await call(db, 'fin_save_category($1, $2, $3)', [debts!.id, 'Préstamos', 'recibo']);
  });

  it('stops the budget of an archived category from this month on', async () => {
    const { db } = context();
    const id = await newCategory(db);
    await today(db, '2026-12-10');
    await setBudget(db, id, '2026-12-01', 500);
    await setBudget(db, id, '2027-03-01', 900);
    await today(db, '2027-01-15');
    await call(db, 'fin_archive_category($1, true)', [id]);
    const months = ['2026-12-01', '2027-01-01', '2027-03-01'];
    expect(await budgets(db, id, ...months)).toEqual([500, 0, 0]);

    // Restored, it is active again and its budget stays at zero.
    await call(db, 'fin_archive_category($1, false)', [id]);
    expect(await budgets(db, id, ...months)).toEqual([500, 0, 0]);
    expect(await all(db, 'select archived_at from public.fin_categories where id = $1', [id])).toEqual([
      { archived_at: null },
    ]);
  });

  it('keeps an archived category at zero when a past month is corrected', async () => {
    const { db } = context();
    const id = await newCategory(db);
    await setBudget(db, id, '2026-11-01', 500);
    await today(db, '2027-01-15');
    await call(db, 'fin_archive_category($1, true)', [id]);
    await setBudget(db, id, '2026-11-01', 600);
    expect(await budgets(db, id, '2026-11-01', '2026-12-01', '2027-01-01', '2027-02-01')).toEqual([600, 600, 0, 0]);
  });

  it('takes no budget above zero from the month an archived category was archived in', async () => {
    const { db } = context();
    const id = await newCategory(db);
    await setBudget(db, id, '2026-11-01', 500);
    await today(db, '2027-01-15');
    await call(db, 'fin_archive_category($1, true)', [id]);
    for (const month of ['2027-01-01', '2027-02-01']) {
      await fails(db, a, 'select public.fin_set_budget($1, $2, 0.01)', [id, month], 'P0001', 'category_archived');
    }
    expect(await budgets(db, id, '2026-12-01', '2027-01-01', '2027-02-01')).toEqual([500, 0, 0]);
    // Zero, and the months before, stay as they were.
    await setBudget(db, id, '2027-02-01', 0);
    await setBudget(db, id, '2026-12-01', 700);
    expect(await budgets(db, id, '2026-11-01', '2026-12-01', '2027-01-01', '2027-02-01')).toEqual([500, 700, 0, 0]);
    // Recovered, it takes one again.
    await call(db, 'fin_archive_category($1, false)', [id]);
    await setBudget(db, id, '2027-01-01', 900);
    expect(await budgets(db, id, '2027-01-01')).toEqual([900]);
  });

  it('carries a budget forward and leaves the past alone', async () => {
    const { db } = context();
    const id = await newCategory(db);
    await setBudget(db, id, '2027-01-01', 100);
    await setBudget(db, id, '2027-03-01', 300);
    expect(await budgets(db, id, '2026-12-01', '2027-02-01', '2027-03-01', '2027-04-01')).toEqual([0, 100, 300, 300]);
  });

  it('replaces later budgets when an earlier month changes', async () => {
    const { db } = context();
    const id = await newCategory(db);
    await setBudget(db, id, '2027-01-01', 100);
    await setBudget(db, id, '2027-03-01', 300);
    await setBudget(db, id, '2027-01-01', 50);
    expect(await budgets(db, id, '2027-01-01', '2027-03-01')).toEqual([50, 50]);
  });
});

describe('accounts', () => {
  it('keeps the leading zeros of an ending', async () => {
    const { db } = context();
    const id = await saveAccount(db, { endings: ['0042'] });
    expect(await endingsOf(db, id)).toEqual(['0042']);
  });

  it('saves every field, trimmed, and replaces the endings without repeating them', async () => {
    const { db } = context();
    const id = await saveAccount(db, { endings: ['1111', '2222'] });
    const same = await saveAccount(db, {
      id,
      name: ' Visa ',
      bank: ' Banco Dos ',
      endings: ['3333', '2222', '3333'],
      usd: true,
      limitDop: '1000.00',
      limitUsd: '200.00',
      closing: 15,
      payment: 5,
      note: 'Nota',
    });
    expect(same).toBe(id);
    expect(await endingsOf(db, id)).toEqual(['2222', '3333']);
    expect(
      await all(
        db,
        `select name, bank, kind, has_usd_line, limit_dop, limit_usd, closing_day, payment_day, note
           from public.fin_accounts`,
      ),
    ).toEqual([
      {
        name: 'Visa',
        bank: 'Banco Dos',
        kind: 'credit',
        has_usd_line: true,
        limit_dop: '1000.00',
        limit_usd: '200.00',
        closing_day: 15,
        payment_day: 5,
        note: 'Nota',
      },
    ]);
  });

  it('refuses an ending that is not four digits', async () => {
    const { db } = context();
    await refusesAccount(db, { endings: ['42'] }, 'fin_account_endings_ending_check', '23514');
  });

  it('refuses an ending of another active account of the same bank', async () => {
    const { db } = context();
    await saveAccount(db, { bank: 'Banco Uno' });
    await refusesAccount(db, { bank: ' banco uno ' }, 'ending_taken');
    const other = await saveAccount(db, { endings: ['2222'] });
    await refusesAccount(db, { id: other, endings: ['2222', '1111'] }, 'ending_taken');
    // Its own ending does not count.
    await saveAccount(db, { id: other, endings: ['2222'] });
  });

  it('allows the same ending in two banks', async () => {
    const { db } = context();
    const one = await saveAccount(db, { bank: 'Banco Uno' });
    const two = await saveAccount(db, { bank: 'Banco Dos' });
    expect(await endingsOf(db, one)).toEqual(['1111']);
    expect(await endingsOf(db, two)).toEqual(['1111']);
  });

  it('checks the endings again when an account comes back', async () => {
    const { db } = context();
    const old = await saveAccount(db);
    await call(db, 'fin_archive_account($1, true)', [old]);
    const fresh = await saveAccount(db);
    await fails(db, a, 'select public.fin_archive_account($1, false)', [old], 'P0001', 'ending_taken');
    await call(db, 'fin_archive_account($1, true)', [fresh]);
    await call(db, 'fin_archive_account($1, false)', [old]);
    expect(await all(db, 'select id from public.fin_accounts where archived_at is null')).toEqual([{ id: old }]);
  });

  it('edits an archived account whose ending was reused, but does not bring it back', async () => {
    const { db } = context();
    const old = await saveAccount(db);
    await call(db, 'fin_archive_account($1, true)', [old]);
    await saveAccount(db);
    await saveAccount(db, { id: old, name: 'Vieja' });
    expect(await all(db, 'select name from public.fin_accounts where id = $1', [old])).toEqual([{ name: 'Vieja' }]);
    expect(await endingsOf(db, old)).toEqual(['1111']);
    await fails(db, a, 'select public.fin_archive_account($1, false)', [old], 'P0001', 'ending_taken');
  });

  it('does not change the kind of an account', async () => {
    const { db } = context();
    const id = await saveAccount(db);
    await refusesAccount(db, { id, kind: 'debit' }, 'kind_fixed');
  });
});

describe('balances', () => {
  it('refuses dollars on a card without a dollar line', async () => {
    const { db } = context();
    const id = await saveAccount(db);
    await fails(db, a, "select public.fin_set_balance($1, 'USD', 10)", [id], 'P0001', 'no_usd_line');
  });

  it('keeps earlier balances when a new one is written', async () => {
    const { db } = context();
    const id = await saveAccount(db, { usd: true });
    await today(db, '2027-01-10');
    await call(db, "fin_set_balance($1, 'DOP', 100)", [id]);
    await today(db, '2027-01-11');
    await call(db, "fin_set_balance($1, 'DOP', -50)", [id]);
    await call(db, "fin_set_balance($1, 'USD', 20)", [id]);
    expect(
      await all(
        db,
        `select currency, amount, noted_at = public.fin_now() as latest from public.fin_balances
          order by noted_at, currency`,
      ),
    ).toEqual([
      { currency: 'DOP', amount: '100.00', latest: false },
      { currency: 'DOP', amount: '-50.00', latest: true },
      { currency: 'USD', amount: '20.00', latest: true },
    ]);
  });
});

describe('balances written at the same instant', () => {
  it('keep their order by noted_at', async () => {
    const { db } = context();
    const id = await saveAccount(db);
    await today(db, '2027-01-10');
    for (const amount of [100, 200, 300]) await call(db, "fin_set_balance($1, 'DOP', $2)", [id, amount]);
    expect(
      await all(
        db,
        `select amount, (extract(epoch from noted_at - public.fin_now()) * 1000000)::int as later
           from public.fin_balances order by noted_at desc`,
      ),
    ).toEqual([
      { amount: '300.00', later: 2 },
      { amount: '200.00', later: 1 },
      { amount: '100.00', later: 0 },
    ]);
  });
});

describe('the dollar rate', () => {
  it('is null while there is none', async () => {
    const { db } = context();
    expect(await rates(db, '2027-01-01')).toEqual([null]);
  });

  it('changes the rate of one past month only', async () => {
    const { db } = context();
    await today(db, '2027-03-15');
    await setRate(db, '2027-01-01', 60);
    await setRate(db, '2027-02-01', 62);
    expect(await rates(db, '2027-01-01', '2027-02-01', '2027-03-01')).toEqual([60, 62, 60]);
    // Correcting it again leaves the month after it, which now has its own row.
    await setRate(db, '2027-02-01', 63);
    expect(await rates(db, '2027-01-01', '2027-02-01', '2027-03-01')).toEqual([60, 63, 60]);
  });

  it('carries the rate of the current month forward', async () => {
    const { db } = context();
    await today(db, '2027-03-15');
    await setRate(db, '2027-01-01', 60);
    await setRate(db, '2027-03-01', 61);
    expect(await rates(db, '2027-02-01', '2027-03-01', '2027-04-01')).toEqual([60, 61, 61]);
  });

  it('uses the first rate for the months before it', async () => {
    const { db } = context();
    await today(db, '2027-03-15');
    await setRate(db, '2027-03-01', 60);
    expect(await rates(db, '2026-01-01', '2027-03-01', '2027-05-01')).toEqual([60, 60, 60]);
  });
});

describe('what the rate sheet says a change reaches', () => {
  const MONTHS = Array.from({ length: 36 }, (_, i) => addMonths('2026-01-01', i));
  const FIRST_RATE = 'Es la primera tasa: vale para todos los meses.';
  const ONLY = 'Solo cambia este mes.';
  const FOLLOWING = 'Los meses siguientes empiezan con esta tasa.';
  const ALL = 'Vale para todos los meses.';
  const BACK = 'Cambia este mes y los anteriores. Los siguientes no cambian.';
  const until = (month: string) => `Vale hasta antes de ${month}, que conserva su propia tasa.`;
  const onlyThis = (next: string) => `Solo cambia este mes: ${next} ya tiene su propia tasa.`;
  const around = (month: string) =>
    `Vale para este mes, los anteriores y los siguientes hasta antes de ${month}, que conserva su propia tasa.`;
  const [START, END] = [MONTHS[0]!, MONTHS.at(-1)!];

  // Today is March 2027. Each case: stored months, the month changed, the first and last months that change.
  it.each<[string, string[], string, string, string, string]>([
    ['no rate, current month', [], '2027-03-01', FIRST_RATE, START, END],
    ['no rate, past month', [], '2027-01-01', FIRST_RATE, START, END],
    ['first before', ['2027-01-01'], '2027-03-01', FOLLOWING, '2027-03-01', END],
    ['first before, later stored', ['2027-01-01', '2027-06-01'], '2027-03-01', until('junio de 2027'), '2027-03-01', '2027-05-01'],
    ['first before, next month stored', ['2027-01-01', '2027-04-01'], '2027-03-01', onlyThis('abril de 2027'), '2027-03-01', '2027-03-01'],
    ['first equal', ['2027-03-01'], '2027-03-01', ALL, START, END],
    ['first equal, later stored', ['2027-03-01', '2027-06-01'], '2027-03-01', around('junio de 2027'), START, '2027-05-01'],
    ['first equal, next month stored', ['2027-03-01', '2027-04-01'], '2027-03-01', BACK, START, '2027-03-01'],
    ['first after', ['2027-06-01'], '2027-03-01', around('junio de 2027'), START, '2027-05-01'],
    ['first is next month', ['2027-04-01'], '2027-03-01', BACK, START, '2027-03-01'],
    ['past month', ['2027-01-01'], '2027-02-01', ONLY, '2027-02-01', '2027-02-01'],
    ['past month, later stored', ['2027-01-01', '2027-06-01'], '2027-02-01', ONLY, '2027-02-01', '2027-02-01'],
    ['past month, first equal', ['2027-01-01'], '2027-01-01', BACK, START, '2027-01-01'],
    ['past month, first after', ['2027-03-01'], '2027-01-01', BACK, START, '2027-01-01'],
  ])('%s', async (_, stored, month, sentence, from, to) => {
    const { db } = context();
    await today(db, '2027-03-15');
    for (const [i, at] of stored.entries()) {
      await db.query('insert into public.fin_rates (user_id, month, usd_rate) values ($1, $2, $3)', [USER_A, at, 50 + i]);
    }
    const before = await rates(db, ...MONTHS);
    const next = stored.find((at) => at > month) ?? null;
    expect(rateReach(month, stored[0] ?? null, next, '2027-03-01')).toBe(sentence);
    await setRate(db, month, 99);
    const after = await rates(db, ...MONTHS);
    const changed = MONTHS.filter((_, i) => before[i] !== after[i]);
    expect(changed).toEqual(MONTHS.filter((m) => m >= from && m <= to));
  });
});

describe('values that are not values', () => {
  it('refuses a month that is not the first day', async () => {
    const { db } = context();
    const id = await newCategory(db);
    for (const month of ['2027-01-02', null, 'infinity']) {
      await fails(db, a, 'select public.fin_set_budget($1, $2, 1)', [id, month], 'P0001', 'invalid_month');
      await fails(db, a, 'select public.fin_set_rate($1, 1)', [month], 'P0001', 'invalid_month');
    }
  });

  it('never writes a missing or meaningless value', async () => {
    const { db } = context();
    const category = await newCategory(db);
    const account = await saveAccount(db);
    await setBudget(db, category, '2027-01-01', 100);
    await setRate(db, '2027-01-01', 60);
    await call(db, 'fin_archive_category($1, true)', [category]);
    await call(db, 'fin_archive_account($1, true)', [account]);
    const state = () =>
      all(
        db,
        `select to_jsonb(t)::text as r from public.fin_categories t
         union all select to_jsonb(t)::text from public.fin_accounts t
         union all select to_jsonb(t)::text from public.fin_account_endings t
         union all select to_jsonb(t)::text from public.fin_balances t
         union all select to_jsonb(t)::text from public.fin_budgets t
         union all select to_jsonb(t)::text from public.fin_rates t
         order by 1`,
      );
    const before = await state();

    const refuses = (expression: string, params: unknown[], code: string, message: string) =>
      fails(db, a, `select public.${expression}`, params, code, message);
    await refuses('fin_archive_category($1, null)', [category], 'P0001', 'missing_value');
    await refuses('fin_archive_account($1, null)', [account], 'P0001', 'missing_value');
    await refuses("fin_save_category(null, null, 'casa')", [], '23502', 'name');
    await refuses('fin_save_category($1, $2, null)', [category, 'Otra'], '23502', 'icon');
    await refusesAccount(db, { id: account, endings: null }, 'missing_value');
    await refusesAccount(db, { id: account, bank: null as unknown as string }, 'bank', '23502');
    await refusesAccount(db, { limitDop: 'NaN' }, 'invalid_amount');
    await refusesAccount(db, { usd: true, limitUsd: 'NaN' }, 'invalid_amount');
    await refuses("fin_set_balance($1, 'DOP', null)", [account], '23502', 'amount');
    await refuses("fin_set_balance($1, 'DOP', 'NaN')", [account], 'P0001', 'invalid_amount');
    await refuses('fin_set_balance($1, null, 1)', [account], '23502', 'currency');
    await refuses("fin_set_budget($1, '2027-01-01', null)", [category], '23502', 'amount');
    await refuses("fin_set_budget($1, '2027-01-01', 'NaN')", [category], 'P0001', 'invalid_amount');
    await refuses("fin_set_rate('2026-01-01', null)", [], '23502', 'usd_rate');
    await refuses("fin_set_rate('2026-01-01', 'NaN')", [], 'P0001', 'invalid_amount');

    expect(await state()).toEqual(before);
  });
});

// numeric accepts 'NaN', which sorts above every number and so passes ">= 0".
describe('the tables', () => {
  it.each([
    ['a peso limit', "insert into public.fin_accounts (user_id, name, kind, limit_dop) values ($1, 'x', 'credit', 'NaN')"],
    [
      'a dollar limit',
      "insert into public.fin_accounts (user_id, name, kind, has_usd_line, limit_usd) values ($1, 'x', 'credit', true, 'NaN')",
    ],
    [
      'a balance',
      `with a as (insert into public.fin_accounts (user_id, name, kind) values ($1, 'x', 'cash') returning id, user_id)
       insert into public.fin_balances (user_id, account_id, currency, amount, noted_at)
       select user_id, id, 'DOP', 'NaN', now() from a`,
    ],
    ['a rate', "insert into public.fin_rates (user_id, month, usd_rate) values ($1, '2027-01-01', 'NaN')"],
    [
      'a budget',
      `with c as (insert into public.fin_categories (user_id, name, icon, position) values ($1, 'x', 'casa', 1)
         returning id, user_id)
       insert into public.fin_budgets (user_id, category_id, month, amount) select user_id, id, '2027-01-01', 'NaN' from c`,
    ],
  ])('refuse %s that is not a number', async (_name, sql) => {
    await expect(context().db.query(sql, [USER_A])).rejects.toMatchObject({ code: '23514' });
  });
});
