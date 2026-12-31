import { createHash } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { fails, insert, run, today, useDb, USER_A, USER_B } from './helpers';

const a = { user: USER_A };
const b = { user: USER_B };
const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const HASH = sha('clave-inventada-a');
const HASH_B = sha('clave-inventada-b');

const context = useDb(async (db) => {
  await db.query('insert into auth.users (id) values ($1), ($2)', [USER_A, USER_B]);
  // No test depends on the real date: "now" is 2027-01-20T12:00:00Z.
  await today(db, '2027-01-20');
  await insert(db, 'fin_ingest_keys', { user_id: USER_A, key_hash: HASH });
  await insert(db, 'fin_ingest_keys', { user_id: USER_B, key_hash: HASH_B });
  await insert(db, 'fin_rates', { user_id: USER_A, month: '2027-01-01', usd_rate: 60 });
  const category = (user_id: string, name: string, position: number, role: string | null = null) =>
    insert(db, 'fin_categories', { user_id, name, icon: 'casa', position, role });
  const account = async (name: string, bank: string, kind: string, endings: string[], user_id = USER_A) => {
    const id = await insert(db, 'fin_accounts', { user_id, name, bank, kind });
    for (const ending of endings) await insert(db, 'fin_account_endings', { user_id, account_id: id, ending });
    return id;
  };
  const data = {
    food: await category(USER_A, 'Comida', 1),
    fun: await category(USER_A, 'Ocio', 2),
    debts: await category(USER_A, 'Deudas', 3, 'debts'),
    others: await category(USER_B, 'Comida', 1),
    card: await account('Tarjeta Uno', 'Banco Uno', 'credit', ['1111']),
    card2: await account('Tarjeta Dos', 'Banco Dos', 'credit', ['0014']),
    savings: await account('Ahorro', 'Banco Uno', 'savings', ['3333']),
    debit: await account('Cuenta', 'Banco Uno', 'debit', ['4444']),
    debit2: await account('Cuenta Dos', 'Banco Dos', 'debit', ['5555']),
    cash: await account('Efectivo', '', 'cash', []),
  };
  await insert(db, 'fin_rules', { user_id: USER_A, contains: 'Colmado', category_id: data.food });
  return data;
});

interface Item {
  email_id?: unknown;
  position?: unknown;
  received_at?: unknown;
  bank?: unknown;
  kind?: unknown;
  occurred_on?: unknown;
  ending?: unknown;
  to_ending?: unknown;
  merchant?: unknown;
  amount?: unknown;
  currency?: unknown;
}

let serial = 0;
/** A purchase of 100 pesos at noon of the 5th in Santo Domingo, unless told otherwise. */
const item = (over: Item = {}): Item => ({
  email_id: `correo-${++serial}`,
  position: 0,
  received_at: '2027-01-05T12:00:00-04:00',
  bank: 'Banco Uno',
  kind: 'purchase',
  occurred_on: '2027-01-05',
  ending: '1111',
  to_ending: null,
  merchant: 'Colmado Uno',
  amount: '100.00',
  currency: 'DOP',
  ...over,
});

/** The same, received at this time of the 5th. */
const at = (time: string, over: Item = {}) => item({ received_at: `2027-01-05T${time}:00-04:00`, ...over });

interface Result {
  saved: number;
  repeated: number;
  pending: number;
  summary: boolean;
}

async function ingest(db: PGlite, items: unknown[], hash = HASH): Promise<Result> {
  const { rows } = await run<{ v: Result }>(db, 'service_role', 'select public.fin_ingest($1, $2) as v', [
    hash,
    JSON.stringify(items),
  ]);
  return rows[0]!.v;
}

async function all<R = Record<string, unknown>>(db: PGlite, sql: string, params: unknown[] = []): Promise<R[]> {
  return (await db.query<R>(sql, params)).rows;
}

interface Movement {
  id: string;
  user_id: string;
  occurred_on: string;
  occurred_at: Date | null;
  type: string;
  merchant: string;
  amount: string;
  currency: string;
  usd_rate: string | null;
  category_id: string | null;
  own_percent: number;
  account_id: string | null;
  to_account_id: string | null;
  status: string;
  source: string;
  estimated: boolean;
  review: string[];
  ending: string | null;
  to_ending: string | null;
  duplicate_of: string | null;
}

const movements = (db: PGlite) =>
  all<Movement>(
    db,
    `select id, user_id, occurred_on::text, occurred_at, type, merchant, amount, currency, usd_rate, category_id,
            own_percent, account_id, to_account_id, status, source, estimated, review, ending, to_ending, duplicate_of
       from public.fin_movements order by created_at, occurred_on, occurred_at, merchant, id`,
  );

/** The movement of this email. */
async function of(db: PGlite, of: Item): Promise<Movement> {
  const rows = await all<{ movement_id: string }>(
    db,
    'select movement_id from public.fin_emails where email_id = $1 and position = $2',
    [of.email_id, of.position],
  );
  return (await movements(db)).find((m) => m.id === rows[0]!.movement_id)!;
}

const emails = (db: PGlite) =>
  all<{
    email_id: string;
    position: number;
    bank: string;
    received_at: Date;
    state: string;
    movement_id: string | null;
  }>(
    db,
    'select email_id, position, bank, received_at, state, movement_id from public.fin_emails order by email_id, position',
  );

const states = async (db: PGlite) => (await emails(db)).map((e) => e.state);

/** One item alone: its movement. */
async function one(db: PGlite, over: Item = {}): Promise<Movement> {
  const sent = item(over);
  await ingest(db, [sent]);
  return of(db, sent);
}

const everything = async (db: PGlite) => ({ movements: await movements(db), emails: await emails(db) });

describe('a purchase', () => {
  it('is an expense with the category of its rule, counted', async () => {
    const { db, data } = context();
    const sent = item();
    expect(await ingest(db, [sent])).toEqual({ saved: 1, repeated: 0, pending: 0, summary: true });
    expect(await movements(db)).toMatchObject([
      {
        user_id: USER_A,
        occurred_on: '2027-01-05',
        occurred_at: new Date('2027-01-05T16:00:00Z'),
        type: 'expense',
        merchant: 'Colmado Uno',
        amount: '100.00',
        currency: 'DOP',
        usd_rate: null,
        category_id: data.food,
        own_percent: 100,
        account_id: data.card,
        to_account_id: null,
        status: 'counted',
        source: 'email',
        estimated: false,
        review: [],
        ending: '1111',
        to_ending: null,
        duplicate_of: null,
      },
    ]);
    expect(await emails(db)).toEqual([
      {
        email_id: sent.email_id,
        position: 0,
        bank: 'Banco Uno',
        received_at: new Date('2027-01-05T16:00:00Z'),
        state: 'linked',
        movement_id: (await movements(db))[0]!.id,
      },
    ]);
  });

  it('asks for a category without a rule', async () => {
    const { db } = context();
    const result = await ingest(db, [item({ merchant: 'Tienda Nueva' })]);
    expect(result.pending).toBe(1);
    expect(await movements(db)).toMatchObject([{ category_id: null, status: 'counted', review: ['category'] }]);
  });

  it.each([
    ['9999', '9999'],
    ['014', '014'],
    [null, null],
    ['', null],
  ])('with the ending %j counts and says it is unknown', async (ending, saved) => {
    const { db } = context();
    expect(await one(db, { ending })).toMatchObject({
      account_id: null,
      ending: saved,
      status: 'counted',
      review: ['unknown_ending'],
    });
  });

  it('keeps the leading zeros and prefers the account of its bank', async () => {
    const { db, data } = context();
    expect(await one(db, { bank: 'BANCO DOS', ending: '0014' })).toMatchObject({
      account_id: data.card2,
      ending: '0014',
      review: [],
    });
  });

  it('takes, for PayPal, the only account with that ending in any bank', async () => {
    const { db, data } = context();
    expect(await one(db, { bank: 'PayPal', ending: '0014' })).toMatchObject({ account_id: data.card2 });
  });

  it('takes the account of its bank when two banks share the ending, and none from a third', async () => {
    const { db, data } = context();
    await insert(db, 'fin_account_endings', { user_id: USER_A, account_id: data.card2, ending: '1111' });
    expect(await one(db, { bank: 'banco  unó' })).toMatchObject({ account_id: data.card });
    expect(await one(db, { bank: 'PayPal', amount: '7' })).toMatchObject({
      account_id: null,
      review: ['unknown_ending', 'paypal'],
    });
  });

  it('ignores archived accounts', async () => {
    const { db, data } = context();
    await db.query('update public.fin_accounts set archived_at = now() where id = $1', [data.card]);
    expect(await one(db)).toMatchObject({ account_id: null, review: ['unknown_ending'] });
  });

  it('has no time when it arrived another day', async () => {
    const { db } = context();
    expect(await one(db, { occurred_on: '2027-01-04' })).toMatchObject({
      occurred_on: '2027-01-04',
      occurred_at: null,
    });
    // 23:30 of the 4th in Santo Domingo, although UTC is in the 5th.
    expect(await one(db, { occurred_on: '2027-01-04', received_at: '2027-01-05T03:30:00Z', amount: '2' })).toMatchObject(
      { occurred_at: new Date('2027-01-05T03:30:00Z') },
    );
  });

  it('takes the day it arrived in Santo Domingo when it has no date', async () => {
    const { db } = context();
    expect(await one(db, { occurred_on: null, received_at: '2027-01-06T02:00:00Z' })).toMatchObject({
      occurred_on: '2027-01-05',
      occurred_at: new Date('2027-01-06T02:00:00Z'),
    });
  });

  it('accepts a date one day after it arrived, not two', async () => {
    const { db } = context();
    expect(await one(db, { occurred_on: '2027-01-06' })).toMatchObject({ occurred_on: '2027-01-06' });
    await ingest(db, [item({ occurred_on: '2027-01-07' })]);
    expect(await states(db)).toEqual(['linked', 'unread']);
  });

  it('trims the merchant and cuts it to 120', async () => {
    const { db } = context();
    expect(await one(db, { merchant: `\u00a0 Colmado ${'x'.repeat(200)} ` })).toMatchObject({
      merchant: `Colmado ${'x'.repeat(112)}`,
    });
  });

  it('keeps dollars with the rate of the month', async () => {
    const { db } = context();
    expect(await one(db, { currency: 'USD', amount: '10.5' })).toMatchObject({
      amount: '10.50',
      currency: 'USD',
      usd_rate: null,
    });
  });
});

describe('high amounts', () => {
  it.each([
    ['9999.99', 'DOP', []],
    ['10000', 'DOP', ['high_amount']],
    ['166.66', 'USD', []],
    ['166.67', 'USD', ['high_amount']],
  ])('%s %s gives %j and counts', async (amount, currency, review) => {
    const { db } = context();
    expect(await one(db, { amount, currency })).toMatchObject({ review, status: 'counted' });
  });

  it('follows the setting', async () => {
    const { db } = context();
    await insert(db, 'fin_settings', { user_id: USER_A, high_amount: 100, summary_email: false });
    const result = await ingest(db, [item()]);
    expect(result).toMatchObject({ pending: 1, summary: false });
    expect(await movements(db)).toMatchObject([{ review: ['high_amount'] }]);
  });

  it('is not said without a rate', async () => {
    const { db } = context();
    await db.query('delete from public.fin_rates');
    expect(await one(db, { currency: 'USD', amount: '5000' })).toMatchObject({ review: [] });
  });

  it('is only for expenses', async () => {
    const { db } = context();
    expect(await one(db, { kind: 'income', amount: '50000' })).toMatchObject({ review: [] });
  });
});

describe('a refund', () => {
  const purchase = (db: PGlite, over: Record<string, unknown>) =>
    insert(db, 'fin_movements', {
      user_id: USER_A,
      occurred_on: '2027-01-02',
      type: 'expense',
      merchant: 'Tienda Nueva',
      amount: 500,
      currency: 'DOP',
      ...over,
    });
  const refund = { kind: 'refund', merchant: 'TIENDA  NUÉVA' };

  it('takes the category and own share of the latest purchase of the merchant', async () => {
    const { db, data } = context();
    await purchase(db, { category_id: data.food, own_percent: 30, occurred_on: '2027-01-01' });
    await purchase(db, { category_id: data.fun, own_percent: 50 });
    await purchase(db, { category_id: data.food, merchant: 'Otra', occurred_on: '2027-01-04' });
    await purchase(db, { category_id: data.food, status: 'discarded', occurred_on: '2027-01-04' });
    expect(await one(db, refund)).toMatchObject({
      type: 'refund',
      category_id: data.fun,
      own_percent: 50,
      account_id: data.card,
      status: 'counted',
      review: [],
    });
  });

  it('finds it in the same batch', async () => {
    const { db, data } = context();
    await insert(db, 'fin_rules', { user_id: USER_A, contains: 'Nueva', category_id: data.fun });
    const bought = at('10:00', { merchant: 'Tienda Nueva' });
    const back = at('11:00', { ...refund, amount: '40' });
    await ingest(db, [back, bought]);
    expect(await of(db, back)).toMatchObject({ category_id: data.fun, review: [] });
  });

  it('looks 90 days back, and no further', async () => {
    const { db, data } = context();
    await purchase(db, { category_id: data.fun, occurred_on: '2026-10-07' });
    expect(await one(db, refund)).toMatchObject({ category_id: data.fun });
    await db.query("update public.fin_movements set occurred_on = '2026-10-06' where type = 'expense'");
    expect(await one(db, { ...refund, amount: '7' })).toMatchObject({ category_id: null, review: ['refund'] });
  });

  it('uses the rule without a purchase, and asks without one', async () => {
    const { db, data } = context();
    expect(await one(db, { kind: 'refund' })).toMatchObject({ category_id: data.food, own_percent: 100, review: [] });
    expect(await one(db, { ...refund, ending: '9999' })).toMatchObject({
      category_id: null,
      review: ['refund', 'unknown_ending'],
      status: 'counted',
    });
  });
});

describe('a transfer', () => {
  const transfer = (over: Item = {}) => ({
    kind: 'transfer',
    ending: '4444',
    to_ending: '3333',
    merchant: 'Persona Inventada',
    ...over,
  });

  it('to a savings account is savings', async () => {
    const { db, data } = context();
    expect(await one(db, transfer())).toMatchObject({
      type: 'savings',
      account_id: data.debit,
      to_account_id: data.savings,
      category_id: null,
      status: 'counted',
      review: [],
      ending: '4444',
      to_ending: '3333',
    });
  });

  it('to another own account is an own movement, of any bank', async () => {
    const { db, data } = context();
    expect(await one(db, transfer({ to_ending: '0014' }))).toMatchObject({
      type: 'own',
      to_account_id: data.card2,
      status: 'counted',
    });
  });

  it('to an ending of two banks is not known', async () => {
    const { db, data } = context();
    await insert(db, 'fin_account_endings', { user_id: USER_A, account_id: data.card2, ending: '3333' });
    expect(await one(db, transfer({ merchant: 'Alguien' }))).toMatchObject({
      type: 'expense',
      to_account_id: null,
      to_ending: '3333',
    });
  });

  it('that only matches the holder name is own, held', async () => {
    const { db, data } = context();
    await insert(db, 'fin_settings', { user_id: USER_A, holder_name: 'Persona Inventada' });
    expect(await one(db, transfer({ to_ending: '9999', merchant: 'PERSONA  INVÉNTADA Segunda' }))).toMatchObject({
      type: 'own',
      account_id: data.debit,
      to_account_id: null,
      status: 'held',
      review: ['unknown_destination'],
    });
  });

  it('to another person is an expense, by the rule of the beneficiary', async () => {
    const { db, data } = context();
    await insert(db, 'fin_settings', { user_id: USER_A, holder_name: 'Persona Inventada' });
    await insert(db, 'fin_rules', { user_id: USER_A, contains: 'Maestra', category_id: data.fun });
    expect(await one(db, transfer({ to_ending: '9999', merchant: 'Maestra Ana' }))).toMatchObject({
      type: 'expense',
      category_id: data.fun,
      to_account_id: null,
      status: 'counted',
      review: [],
    });
    expect(await one(db, transfer({ to_ending: null, merchant: 'Otra Gente', amount: '12' }))).toMatchObject({
      type: 'expense',
      category_id: null,
      review: ['category'],
    });
  });

  it('is not the holder without a name configured', async () => {
    const { db } = context();
    expect(await one(db, transfer({ to_ending: null }))).toMatchObject({ type: 'expense' });
  });

  it('with the same account on both sides leaves the origin empty', async () => {
    const { db, data } = context();
    expect(await one(db, transfer({ ending: '3333' }))).toMatchObject({
      account_id: null,
      to_account_id: data.savings,
    });
  });
});

describe('a card payment', () => {
  it('is an own movement to that card', async () => {
    const { db, data } = context();
    const paid = { kind: 'card_payment', ending: null, to_ending: '0014', bank: 'Banco Dos', merchant: 'Pago' };
    expect(await one(db, paid)).toMatchObject({
      type: 'own',
      account_id: null,
      to_account_id: data.card2,
      status: 'counted',
      review: [],
    });
  });
});

describe('a withdrawal', () => {
  const withdrawal = { kind: 'withdrawal', ending: '4444', merchant: 'Retiro' };

  it('goes to the only cash account', async () => {
    const { db, data } = context();
    expect(await one(db, withdrawal)).toMatchObject({
      type: 'own',
      account_id: data.debit,
      to_account_id: data.cash,
      status: 'counted',
      review: [],
    });
  });

  it.each(['two', 'none'])('has no destination with %s cash accounts', async (how) => {
    const { db, data } = context();
    if (how === 'two') await insert(db, 'fin_accounts', { user_id: USER_A, name: 'Sobre', kind: 'cash' });
    else await db.query('update public.fin_accounts set archived_at = now() where id = $1', [data.cash]);
    expect(await one(db, withdrawal)).toMatchObject({ type: 'own', to_account_id: null });
  });
});

describe('a withdrawal that names the cash account', () => {
  it('leaves the origin empty', async () => {
    const { db, data } = context();
    await insert(db, 'fin_account_endings', { user_id: USER_A, account_id: data.cash, ending: '0000' });
    const movement = await one(db, { kind: 'withdrawal', ending: '0000' });
    expect(movement).toMatchObject({ type: 'own', account_id: null, to_account_id: data.cash, status: 'counted' });
    expect(await states(db)).toEqual(['linked']);
  });
});

describe('an income', () => {
  const income = { kind: 'income', ending: '4444', merchant: 'Nómina' };

  it('is saved as it comes', async () => {
    const { db, data } = context();
    expect(await one(db, income)).toMatchObject({
      type: 'income',
      amount: '100.00',
      account_id: data.debit,
      estimated: false,
      review: [],
    });
  });

  it('without an amount takes the payroll one, estimated', async () => {
    const { db } = context();
    await insert(db, 'fin_settings', { user_id: USER_A, payroll_amount: '1234.50' });
    expect(await one(db, { ...income, amount: null, currency: null })).toMatchObject({
      amount: '1234.50',
      currency: 'DOP',
      estimated: true,
    });
  });

  it('without an amount or a payroll is not understood, until it is configured', async () => {
    const { db } = context();
    const sent = item({ ...income, amount: null });
    expect(await ingest(db, [sent])).toMatchObject({ saved: 0, pending: 1 });
    expect(await states(db)).toEqual(['unread']);
    expect(await movements(db)).toEqual([]);
    await insert(db, 'fin_settings', { user_id: USER_A, payroll_amount: 900 });
    expect(await ingest(db, [sent])).toEqual({ saved: 1, repeated: 0, pending: 0, summary: true });
    expect(await of(db, sent)).toMatchObject({ amount: '900.00', estimated: true });
  });
});

describe('a notice not understood', () => {
  const unread = (over: Item = {}) =>
    item({ kind: 'unread', occurred_on: null, amount: null, currency: null, merchant: null, ...over });

  it('only leaves its email, pending', async () => {
    const { db } = context();
    expect(await ingest(db, [unread()])).toEqual({ saved: 0, repeated: 0, pending: 1, summary: true });
    expect(await movements(db)).toEqual([]);
    expect(await emails(db)).toMatchObject([{ state: 'unread', movement_id: null, bank: 'Banco Uno' }]);
  });

  it('is completed by a later reading, once', async () => {
    const { db } = context();
    const sent = unread();
    await ingest(db, [sent]);
    expect(await ingest(db, [sent])).toMatchObject({ saved: 0, repeated: 1, pending: 1 });
    const understood = item({ email_id: sent.email_id });
    expect(await ingest(db, [understood])).toEqual({ saved: 1, repeated: 0, pending: 0, summary: true });
    expect(await states(db)).toEqual(['linked']);
    expect(await ingest(db, [understood])).toMatchObject({ saved: 0, repeated: 1 });
    expect(await movements(db)).toHaveLength(1);
  });

  it('is left alone once the user resolved it', async () => {
    const { db } = context();
    const sent = unread();
    await ingest(db, [sent]);
    await db.query("update public.fin_emails set state = 'skipped'");
    expect(await ingest(db, [item({ email_id: sent.email_id })])).toMatchObject({ saved: 0, repeated: 1 });
    expect(await movements(db)).toEqual([]);
  });
});

describe('before capture_from', () => {
  it('is confirmed without a movement, and stays so', async () => {
    const { db } = context();
    const old = item({ occurred_on: '2026-12-31', received_at: '2027-01-01T12:00:00-04:00' });
    const unread = item({ kind: 'unread', occurred_on: null, received_at: '2026-12-30T12:00:00-04:00' });
    const broken = item({ amount: 'x', occurred_on: '2026-12-30', received_at: '2026-12-30T12:00:00-04:00' });
    expect(await ingest(db, [old, unread, broken])).toEqual({ saved: 0, repeated: 0, pending: 0, summary: true });
    expect(await states(db)).toEqual(['skipped', 'skipped', 'skipped']);
    expect(await movements(db)).toEqual([]);
    expect(await ingest(db, [old])).toMatchObject({ saved: 0, repeated: 1 });
  });

  it('compares the date of the movement, not of the arrival', async () => {
    const { db } = context();
    await ingest(db, [item({ occurred_on: '2027-01-01', received_at: '2026-12-31T23:00:00-04:00' })]);
    expect(await states(db)).toEqual(['linked']);
  });

  it('resolves an unread one that turns out to be old', async () => {
    const { db } = context();
    const sent = item({ kind: 'unread', occurred_on: null });
    await ingest(db, [sent]);
    expect(await ingest(db, [item({ email_id: sent.email_id, occurred_on: '2026-12-31' })])).toMatchObject({
      saved: 0,
      pending: 0,
    });
    expect(await states(db)).toEqual(['skipped']);
  });
});

describe('values that cannot be used', () => {
  it.each<[string, Item]>([
    ['no amount', { amount: null }],
    ['an empty amount', { amount: '' }],
    ['a number for amount', { amount: 100 }],
    ['a comma', { amount: '1,234.56' }],
    ['three decimals', { amount: '1.005' }],
    ['zero', { amount: '0.00' }],
    ['a negative amount', { amount: '-5' }],
    ['NaN', { amount: 'NaN' }],
    ['a huge amount', { amount: '1'.repeat(13) }],
    ['another currency', { currency: 'EUR' }],
    ['no currency', { currency: null }],
    ['another kind', { kind: 'gift' }],
    ['no kind', { kind: null }],
    ['an endless merchant', { merchant: 'x'.repeat(1001) }],
    ['a number for merchant', { merchant: 5 }],
    ['a number for ending', { ending: 14 }],
    ['an endless ending', { to_ending: '1'.repeat(11) }],
    ['a day that does not exist', { occurred_on: '2027-02-30' }],
    ['a word for a day', { occurred_on: 'today' }],
    ['no bank', { bank: null }],
    ['an endless bank', { bank: 'x'.repeat(41) }],
    ['no arrival', { received_at: null }],
    ['a word for arrival', { received_at: 'now' }],
    ['a position that is not a number', { position: 'first' }],
  ])('with %s is left unread and the others go in', async (_name, over) => {
    const { db } = context();
    const bad = item({ merchant: 'Secreto', ...over });
    const result = await ingest(db, [at('09:00'), bad, at('15:00', { amount: '2' })]);
    expect(result).toEqual({ saved: 2, repeated: 0, pending: 1, summary: true });
    const row = (await emails(db)).find((e) => e.email_id === bad.email_id)!;
    expect(row).toMatchObject({ state: 'unread', movement_id: null, position: 0 });
    expect(await movements(db)).toHaveLength(2);
  });

  it.each<[string, unknown]>([
    ['no email_id', item({ email_id: null })],
    ['an empty email_id', item({ email_id: '  ' })],
    ['a number for email_id', item({ email_id: 5 })],
    ['an endless email_id', item({ email_id: 'x'.repeat(201) })],
    ['a text', 'hola'],
    ['a null', null],
    ['a list', [1]],
  ])('ignores an item with %s', async (_name, bad) => {
    const { db } = context();
    expect(await ingest(db, [bad, item()])).toEqual({ saved: 1, repeated: 0, pending: 0, summary: true });
    expect(await emails(db)).toHaveLength(1);
  });

  /** Stands in for a constraint nobody foresaw, or for a passing fault. */
  const sabotage = (db: PGlite, code: string) =>
    db.exec(`
      create function public.test_break() returns trigger language plpgsql as $$
      begin
        if new.merchant = 'Roto' then raise exception using errcode = '${code}'; end if;
        return new;
      end $$;
      create trigger test_break before insert on public.fin_movements
        for each row execute function public.test_break();`);

  it('keeps the batch when the database refuses one movement', async () => {
    const { db } = context();
    await sabotage(db, '23514');
    const result = await ingest(db, [at('09:00'), at('10:00', { merchant: 'Roto' }), at('11:00', { amount: '2' })]);
    expect(result).toEqual({ saved: 2, repeated: 0, pending: 1, summary: true });
    expect((await states(db)).filter((s) => s === 'unread')).toHaveLength(1);
  });

  it('saves nothing on any other fault, so it is sent again', async () => {
    const { db } = context();
    await sabotage(db, '40001');
    await fails(
      db,
      'service_role',
      'select public.fin_ingest($1, $2)',
      [HASH, JSON.stringify([at('09:00'), at('10:00', { merchant: 'Roto' })])],
      '40001',
      '',
    );
    expect(await emails(db)).toEqual([]);
    expect(await movements(db)).toEqual([]);
  });

  it.each([null, '{}', '"x"'])('refuses the batch %j', async (batch) => {
    const { db } = context();
    await fails(db, 'service_role', 'select public.fin_ingest($1, $2)', [HASH, batch], 'P0001', 'invalid_batch');
  });
});

describe('sending again', () => {
  const batch = () => [
    at('09:00', { merchant: 'Tienda Nueva' }),
    at('10:00', { amount: '20' }),
    at('11:00', { kind: 'transfer', ending: '4444', to_ending: '3333', amount: '30' }),
    at('11:30', { kind: 'unread' }),
    at('12:00', { occurred_on: '2026-12-31', amount: '40' }),
    at('13:00', { email_id: 'doble', amount: '50' }),
    at('13:00', { email_id: 'doble', position: 1, amount: '50' }),
  ];

  it('the same batch creates nothing', async () => {
    const { db } = context();
    const items = batch();
    expect(await ingest(db, items)).toMatchObject({ saved: 5, repeated: 0 });
    const before = await everything(db);
    expect(await ingest(db, items)).toEqual({ saved: 0, repeated: 7, pending: 2, summary: true });
    expect(await everything(db)).toEqual(before);
  });

  it('in overlapping parts creates each once', async () => {
    const { db } = context();
    const items = batch();
    expect(await ingest(db, items.slice(0, 4))).toMatchObject({ saved: 3, repeated: 0 });
    expect(await ingest(db, items.slice(2))).toMatchObject({ saved: 2, repeated: 2 });
    expect(await movements(db)).toHaveLength(5);
    expect(await emails(db)).toHaveLength(7);
  });

  it('counts an item twice in one batch once', async () => {
    const { db } = context();
    const sent = item();
    expect(await ingest(db, [sent, sent])).toMatchObject({ saved: 1, repeated: 1 });
    expect(await movements(db)).toHaveLength(1);
  });

  it('keeps what the user changed or deleted', async () => {
    const { db, data } = context();
    const items = batch();
    await ingest(db, items);
    const changed = await of(db, items[0]!);
    await db.query(
      `update public.fin_movements set category_id = $1, amount = 1, status = 'discarded', review = '{}',
         merchant = 'Mío', own_percent = 10 where id = $2`,
      [data.fun, changed.id],
    );
    await db.query('delete from public.fin_movements where id = $1', [(await of(db, items[1]!)).id]);
    const before = await everything(db);
    expect(await ingest(db, items)).toMatchObject({ saved: 0, repeated: 7 });
    expect(await everything(db)).toEqual(before);
    expect((await emails(db)).filter((e) => e.state === 'linked' && e.movement_id === null)).toHaveLength(1);
  });

  // One test connection cannot race itself: the lock and the key are looked for instead.
  it('waits for the other changes of that user', async () => {
    const { db } = context();
    const locks = async () => (await all(db, "select 1 from pg_locks where locktype = 'advisory'")).length;
    expect(await locks()).toBe(0);
    await ingest(db, []);
    expect(await locks()).toBe(1);
    await db.query('select public.fin_lock_user($1)', [USER_A]);
    expect(await locks()).toBe(1);
  });

  it('cannot store one email and position twice', async () => {
    const { db } = context();
    const sent = item();
    await ingest(db, [sent]);
    await fails(
      db,
      'superuser',
      `insert into public.fin_emails (user_id, email_id, position, bank, received_at, state)
       values ($1, $2, 0, 'Banco Uno', now(), 'unread')`,
      [USER_A, sent.email_id],
      '23505',
      'fin_emails_pkey',
    );
  });
});

describe('possible repeats', () => {
  it('holds the same notice of the same bank up to 15 minutes later', async () => {
    const { db } = context();
    const first = at('12:00');
    const soon = at('12:10');
    const late = at('12:36');
    const limit = at('12:51');
    await ingest(db, [first, soon]);
    await ingest(db, [late]);
    await ingest(db, [limit]);
    expect(await of(db, soon)).toMatchObject({
      status: 'held',
      review: ['duplicate'],
      duplicate_of: (await of(db, first)).id,
    });
    expect(await of(db, first)).toMatchObject({ status: 'counted', duplicate_of: null });
    expect(await of(db, late)).toMatchObject({ status: 'counted', review: [] });
    expect(await of(db, limit)).toMatchObject({ status: 'held', duplicate_of: (await of(db, late)).id });
  });

  it('counts both at 20 minutes', async () => {
    const { db } = context();
    await ingest(db, [at('12:00'), at('12:20')]);
    expect((await movements(db)).map((m) => m.status)).toEqual(['counted', 'counted']);
  });

  it('counts both of the same bank on different days', async () => {
    const { db } = context();
    await ingest(db, [
      item({ received_at: '2027-01-05T23:55:00-04:00' }),
      item({ received_at: '2027-01-06T00:05:00-04:00', occurred_on: '2027-01-06' }),
    ]);
    expect((await movements(db)).map((m) => m.status)).toEqual(['counted', 'counted']);
  });

  it.each([
    ['2027-01-06', ['paypal', 'duplicate']],
    ['2027-01-04', ['paypal', 'duplicate']],
    ['2027-01-07', ['paypal']],
  ])('compares PayPal with the card with a day of margin: %s gives %j', async (day, review) => {
    const { db } = context();
    await ingest(db, [item()]);
    const paypal = item({ bank: 'PayPal', occurred_on: day, received_at: `${day}T20:00:00-04:00` });
    await ingest(db, [paypal]);
    expect(await of(db, paypal)).toMatchObject({ status: 'held', review });
  });

  it.each<[string, Item]>([
    ['amount', { amount: '100.01' }],
    ['currency', { currency: 'USD' }],
    ['type', { kind: 'refund' }],
    ['account', { ending: '4444' }],
  ])('needs the same %s', async (_name, over) => {
    const { db } = context();
    await ingest(db, [at('12:00'), at('12:05', over)]);
    expect((await movements(db)).map((m) => m.status)).toEqual(['counted', 'counted']);
  });

  it('compares bank and ending when the account is not known', async () => {
    const { db } = context();
    await ingest(db, [
      at('12:00', { ending: '9999' }),
      at('12:05', { ending: '8888' }),
      at('12:06', { ending: '9999', bank: 'Banco Dos' }),
    ]);
    expect((await movements(db)).map((m) => m.status)).toEqual(['counted', 'counted', 'counted']);
    const again = at('12:10', { ending: '9999' });
    await ingest(db, [again]);
    expect(await of(db, again)).toMatchObject({ status: 'held', review: ['unknown_ending', 'duplicate'] });
  });

  it('never compares two items of one email', async () => {
    const { db } = context();
    await ingest(db, [item({ email_id: 'doble' }), item({ email_id: 'doble', position: 1 })]);
    expect((await movements(db)).map((m) => m.status)).toEqual(['counted', 'counted']);
  });

  it('ignores discarded and manual movements', async () => {
    const { db, data } = context();
    await ingest(db, [at('12:00')]);
    await db.query("update public.fin_movements set status = 'discarded'");
    await insert(db, 'fin_movements', {
      user_id: USER_A,
      occurred_on: '2027-01-05',
      type: 'expense',
      amount: 100,
      currency: 'DOP',
      account_id: data.card,
    });
    const again = at('12:05');
    await ingest(db, [again]);
    expect(await of(db, again)).toMatchObject({ status: 'counted' });
  });
});

describe('two notices of one transfer', () => {
  /** The bank that pays, and the card that receives. */
  const paid = (over: Item = {}) =>
    at('10:00', { kind: 'transfer', ending: '4444', to_ending: '0014', merchant: 'Pago', ...over });
  const received = (over: Item = {}) =>
    at('10:05', { kind: 'card_payment', bank: 'Banco Dos', ending: null, to_ending: '0014', ...over });
  const holder = (db: PGlite) => insert(db, 'fin_settings', { user_id: USER_A, holder_name: 'Persona Inventada' });

  it.each(['payer first', 'receiver first'])('are joined into one, %s', async (order) => {
    const { db, data } = context();
    const one = paid();
    const two = received();
    const [first, second] = order === 'payer first' ? [one, two] : [two, one];
    expect(await ingest(db, [first])).toMatchObject({ saved: 1 });
    expect(await ingest(db, [second])).toMatchObject({ saved: 1, pending: 0 });
    expect(await movements(db)).toMatchObject([
      { type: 'own', account_id: data.debit, to_account_id: data.card2, status: 'counted', review: [] },
    ]);
    expect((await emails(db)).map((e) => e.movement_id)).toEqual([expect.any(String), expect.any(String)]);
    expect(await ingest(db, [first, second])).toMatchObject({ saved: 0, repeated: 2 });
    expect(await movements(db)).toHaveLength(1);
  });

  it('count the held one once the destination is known', async () => {
    const { db, data } = context();
    await holder(db);
    await ingest(db, [paid({ to_ending: null, merchant: 'Persona Inventada' })]);
    expect(await movements(db)).toMatchObject([{ status: 'held', review: ['unknown_destination'] }]);
    await ingest(db, [received()]);
    expect(await movements(db)).toMatchObject([
      { type: 'own', to_account_id: data.card2, to_ending: '0014', status: 'counted', review: [] },
    ]);
  });

  it('turn it into savings when the destination is a savings account', async () => {
    const { db, data } = context();
    await holder(db);
    await ingest(db, [paid({ to_ending: null, merchant: 'Persona Inventada' })]);
    await ingest(db, [at('10:05', { kind: 'transfer', bank: 'Banco Dos', ending: null, to_ending: '3333' })]);
    expect(await movements(db)).toMatchObject([
      { type: 'savings', account_id: data.debit, to_account_id: data.savings, status: 'counted' },
    ]);
  });

  it.each([
    ['2027-01-07', 1],
    ['2027-01-08', 2],
  ])('allow two days between them: %s', async (day, count) => {
    const { db } = context();
    await ingest(db, [paid()]);
    await ingest(db, [received({ occurred_on: day, received_at: `${day}T10:00:00-04:00` })]);
    expect(await movements(db)).toHaveLength(count);
  });

  it('never overwrite a side', async () => {
    const { db, data } = context();
    await ingest(db, [paid()]);
    // Another ending for the same two accounts.
    await insert(db, 'fin_account_endings', { user_id: USER_A, account_id: data.card2, ending: '2020' });
    await ingest(db, [received({ to_ending: '2020' })]);
    expect(await movements(db)).toMatchObject([{ to_ending: '0014', to_account_id: data.card2, ending: '4444' }]);
  });

  it('with two possible partners hold the new one', async () => {
    const { db } = context();
    const first = paid();
    const second = at('11:00', { kind: 'transfer', ending: '3333', to_ending: '0014' });
    await ingest(db, [first, second]);
    const third = received({ received_at: '2027-01-05T11:05:00-04:00' });
    expect(await ingest(db, [third])).toMatchObject({ saved: 1, pending: 1 });
    expect(await movements(db)).toHaveLength(3);
    expect(await of(db, third)).toMatchObject({
      status: 'held',
      review: ['duplicate'],
      duplicate_of: (await of(db, first)).id,
    });
  });

  it('hold the new one when its only partner could pair with another', async () => {
    const { db } = context();
    const earlier = paid({ occurred_on: '2027-01-01', received_at: '2027-01-01T10:00:00-04:00' });
    const card = received();
    await ingest(db, [earlier, card]);
    expect(await movements(db)).toHaveLength(2);
    // As if the user had corrected the date of the first one.
    await db.query("update public.fin_movements set occurred_on = '2027-01-05', occurred_at = null where id = $1", [
      (await of(db, earlier)).id,
    ]);
    const later = paid({ received_at: '2027-01-05T18:00:00-04:00' });
    await ingest(db, [later]);
    expect(await of(db, later)).toMatchObject({ status: 'held', review: ['duplicate'] });
  });

  it('leave a joined movement out of later pairs', async () => {
    const { db } = context();
    await ingest(db, [paid(), received()]);
    const later = [
      paid({ received_at: '2027-01-05T15:00:00-04:00' }),
      received({ received_at: '2027-01-05T15:05:00-04:00' }),
    ];
    await ingest(db, later);
    expect(await movements(db)).toMatchObject([{ status: 'counted' }, { status: 'counted' }]);
  });

  it('hold a second copy of a joined one that comes soon', async () => {
    const { db } = context();
    await ingest(db, [paid(), received()]);
    const copy = paid({ received_at: '2027-01-05T10:08:00-04:00' });
    await ingest(db, [copy]);
    expect(await of(db, copy)).toMatchObject({ status: 'held', review: ['duplicate'] });
  });

  it('join past a held copy', async () => {
    const { db } = context();
    const first = paid();
    const copy = paid({ received_at: '2027-01-05T10:02:00-04:00' });
    const card = received();
    await ingest(db, [first, copy, card]);
    expect(await of(db, card)).toMatchObject({ id: (await of(db, first)).id });
  });

  it.each(['withdrawal first', 'payment first'])('never pair a withdrawal, %s', async (order) => {
    const { db } = context();
    const cash = at('10:00', { kind: 'withdrawal', ending: '4444' });
    // A card nobody registered: nothing about it contradicts a withdrawal.
    const card = received({ to_ending: null });
    await ingest(db, order === 'withdrawal first' ? [cash] : [card]);
    await ingest(db, order === 'withdrawal first' ? [card] : [cash]);
    expect(await movements(db)).toHaveLength(2);
  });
});

describe('the key', () => {
  it.each([sha('otra'), '', null])('refuses the hash %j', async (hash) => {
    const { db } = context();
    await fails(db, 'service_role', 'select public.fin_ingest($1, $2)', [hash, '[]'], 'P0001', 'invalid_key');
  });

  it('refuses a revoked or replaced one', async () => {
    const { db } = context();
    await run(db, a, 'select public.fin_revoke_ingest_key()');
    const sql = 'select public.fin_ingest($1, $2)';
    await fails(db, 'service_role', sql, [HASH, JSON.stringify([item()])], 'P0001', 'invalid_key');
    await run(db, b, 'select public.fin_create_ingest_key()');
    await fails(db, 'service_role', sql, [HASH_B, '[]'], 'P0001', 'invalid_key');
    expect(await emails(db)).toEqual([]);
  });

  it('writes only in the account of its owner', async () => {
    const { db, data } = context();
    const sent = item();
    await ingest(db, [sent]);
    // The same identifier, rules and accounts of A are nothing to B.
    expect(await ingest(db, [sent], HASH_B)).toMatchObject({ saved: 1, repeated: 0, pending: 1 });
    expect(await movements(db)).toHaveLength(2);
    expect((await movements(db)).find((m) => m.user_id === USER_B)).toMatchObject({
      category_id: null,
      account_id: null,
      status: 'counted',
      review: ['category', 'unknown_ending'],
    });
    expect((await movements(db)).find((m) => m.user_id === USER_A)).toMatchObject({ category_id: data.food });
  });

  it.each(['anon', 'authenticated'])('is used by the server only, not by %s', async (who) => {
    const { db } = context();
    const actor = who === 'anon' ? 'anon' : a;
    await fails(db, actor, "select public.fin_ingest($1, '[]')", [HASH], '42501', 'permission denied');
    await fails(db, actor, 'select * from public.fin_emails', [], '42501', 'permission denied');
  });
});

describe('the reading', () => {
  const reading = async (db: PGlite) =>
    (
      await all<{ last_read_at: Date; last_email_at: Date | null }>(
        db,
        'select last_read_at, last_email_at from public.fin_readings where user_id = $1',
        [USER_A],
      )
    )[0];
  const NOW = new Date('2027-01-20T12:00:00Z');

  it('is noted by an empty batch', async () => {
    const { db } = context();
    expect(await ingest(db, [])).toEqual({ saved: 0, repeated: 0, pending: 0, summary: true });
    expect(await reading(db)).toEqual({ last_read_at: NOW, last_email_at: null });
  });

  it('keeps the latest arrival, never going back', async () => {
    const { db } = context();
    await ingest(db, [at('12:00'), at('15:00', { kind: 'unread' }), at('09:00', { amount: '2' })]);
    expect(await reading(db)).toEqual({ last_read_at: NOW, last_email_at: new Date('2027-01-05T19:00:00Z') });
    await ingest(db, [at('08:00', { amount: '3' })]);
    await ingest(db, []);
    expect((await reading(db))!.last_email_at).toEqual(new Date('2027-01-05T19:00:00Z'));
  });

  it('never notes a future arrival', async () => {
    const { db } = context();
    await ingest(db, [item({ received_at: '2027-02-01T12:00:00Z', occurred_on: '2027-02-01' })]);
    expect((await reading(db))!.last_email_at).toEqual(NOW);
  });
});

describe('fin_set_movement_category', () => {
  const set = 'select public.fin_set_movement_category($1, $2, $3)';
  const setCategory = (db: PGlite, id: string, category: string | null, always = false) =>
    run(db, a, set, [id, category, always]);
  const rules = (db: PGlite) =>
    all(db, 'select contains, category_id from public.fin_rules where user_id = $1 order by contains', [USER_A]);

  it('changes the category and clears its reason, leaving the rest', async () => {
    const { db, data } = context();
    const m = await one(db, { merchant: 'Tienda Nueva', ending: '9999' });
    await db.query("update public.fin_movements set status = 'held'");
    await setCategory(db, m.id, data.fun);
    expect(await movements(db)).toMatchObject([{ category_id: data.fun, status: 'held', review: ['unknown_ending'] }]);
    expect(await rules(db)).toHaveLength(1);
    await setCategory(db, m.id, null);
    expect(await movements(db)).toMatchObject([{ category_id: null }]);
  });

  it('clears the refund reason', async () => {
    const { db, data } = context();
    const m = await one(db, { kind: 'refund', merchant: 'Tienda Nueva' });
    await setCategory(db, m.id, data.fun);
    expect(await movements(db)).toMatchObject([{ review: [] }]);
  });

  it('with "always" creates the rule, or changes it, and no other movement', async () => {
    const { db, data } = context();
    const first = at('09:00', { merchant: 'Tienda Nueva' });
    const second = at('15:00', { merchant: 'Tienda Nueva' });
    await ingest(db, [first, second]);
    await setCategory(db, (await of(db, first)).id, data.fun, true);
    expect(await rules(db)).toEqual([
      { contains: 'Colmado', category_id: data.food },
      { contains: 'Tienda Nueva', category_id: data.fun },
    ]);
    expect(await of(db, second)).toMatchObject({ category_id: null, review: ['category'] });
    await db.query("update public.fin_rules set contains = 'TIENDA NUÉVA' where category_id = $1", [data.fun]);
    await setCategory(db, (await of(db, second)).id, data.food, true);
    expect(await rules(db)).toEqual([
      { contains: 'Colmado', category_id: data.food },
      { contains: 'TIENDA NUÉVA', category_id: data.food },
    ]);
  });

  it('uses the first 60 characters of a long merchant', async () => {
    const { db, data } = context();
    const m = await one(db, { merchant: `${'x'.repeat(59)} yz` });
    await setCategory(db, m.id, data.fun, true);
    expect(await rules(db)).toContainEqual({ contains: 'x'.repeat(59), category_id: data.fun });
  });

  it.each(['', 'a'])('cannot make a rule of the merchant %j', async (merchant) => {
    const { db, data } = context();
    const m = await one(db, { merchant });
    await fails(db, a, set, [m.id, data.fun, true], 'P0001', 'invalid_merchant');
    await setCategory(db, m.id, data.fun);
  });

  it('cannot make a rule without a category, and needs to be told', async () => {
    const { db, data } = context();
    const m = await one(db);
    await fails(db, a, set, [m.id, null, true], 'P0001', 'missing_value');
    await fails(db, a, set, [m.id, data.fun, null], 'P0001', 'missing_value');
  });

  it('refuses a foreign movement or category, an archived one and other types', async () => {
    const { db, data } = context();
    const m = await one(db);
    const own = await one(db, { kind: 'card_payment', to_ending: '0014' });
    await fails(db, b, set, [m.id, data.others, false], 'P0001', 'not_found');
    await fails(db, a, set, [m.id, data.others, false], 'P0001', 'not_found');
    await fails(db, a, set, [null, data.fun, false], 'P0001', 'not_found');
    await fails(db, a, set, [own.id, data.fun, false], 'P0001', 'invalid_type');
    await db.query('update public.fin_categories set archived_at = now() where id = $1', [data.fun]);
    await fails(db, a, set, [m.id, data.fun, false], 'P0001', 'category_archived');
  });
});

describe('fin_movement_reviews', () => {
  const reviews = async (db: PGlite, category: string | null, actor = a) =>
    (
      await run<{ v: unknown[] }>(db, actor, "select public.fin_movement_reviews('2027-01-01', $1) as v", [category])
    ).rows[0]!.v;

  it('lists what there is to show of the movements of a category', async () => {
    const { db, data } = context();
    const plain = at('09:00', { ending: null, amount: '1' });
    const known = at('10:00', { amount: '2' });
    const none = at('11:00', { merchant: 'Tienda Nueva' });
    await ingest(db, [plain, known, none]);
    await insert(db, 'fin_movements', {
      user_id: USER_A,
      occurred_on: '2027-01-05',
      type: 'expense',
      amount: 5,
      currency: 'DOP',
      category_id: data.food,
    });
    expect(await reviews(db, data.food)).toEqual([
      { id: (await of(db, known)).id, review: [], ending: '1111', to_ending: null },
      { id: (await of(db, plain)).id, review: ['unknown_ending'], ending: null, to_ending: null },
    ]);
    expect(await reviews(db, null)).toEqual([
      { id: (await of(db, none)).id, review: ['category'], ending: '1111', to_ending: null },
    ]);
  });

  it('refuses a bad month or a foreign category', async () => {
    const { db, data } = context();
    await fails(db, a, "select public.fin_movement_reviews('2027-01-02', null)", [], 'P0001', 'invalid_month');
    await fails(db, b, "select public.fin_movement_reviews('2027-01-01', $1)", [data.food], 'P0001', 'not_found');
  });
});

describe('the sums still reconcile', () => {
  it('in the summary, the list, the comparison and the balances', async () => {
    const { db, data } = context();
    for (const account of [data.card, data.card2, data.savings, data.debit, data.cash]) {
      await insert(db, 'fin_balances', {
        user_id: USER_A,
        account_id: account,
        currency: 'DOP',
        amount: 1000,
        noted_at: '2027-01-01T00:00:00-04:00',
      });
    }
    await ingest(db, [
      at('09:00', { amount: '200' }),
      at('09:05', { amount: '200' }), // held copy
      at('10:00', { kind: 'refund', amount: '50' }),
      at('11:00', { merchant: 'Tienda Nueva', currency: 'USD', amount: '2' }),
      at('12:00', { kind: 'transfer', ending: '4444', to_ending: '0014', amount: '300' }),
      at('12:05', { kind: 'card_payment', bank: 'Banco Dos', ending: null, to_ending: '0014', amount: '300' }),
      at('13:00', { kind: 'withdrawal', ending: '4444', amount: '40' }),
      at('14:00', { kind: 'income', ending: '4444', amount: '500' }),
      at('15:00', { kind: 'transfer', ending: '4444', to_ending: '3333', amount: '10' }),
    ]);
    const value = async <T>(call: string) => (await run<{ v: T }>(db, a, `select public.${call} as v`)).rows[0]!.v;
    const summary = await value<{
      spent: number;
      income: number;
      held: number;
      categories: { id: string | null; spent: number }[];
    }>("fin_month_summary('2027-01-01')");
    // 200 - 50 of food, and 2 dollars at 60 without category.
    expect(summary).toMatchObject({ spent: 270, income: 500, held: 1 });
    const listed = await value<{ status: string; own_pesos: number }[]>(
      `fin_category_movements('2027-01-01', '${data.food}')`,
    );
    expect(listed.filter((m) => m.status === 'counted').reduce((sum, m) => sum + m.own_pesos, 0)).toBe(150);
    expect(await value("fin_month_comparison('2027-01-01')")).toMatchObject({ current_total: 270 });
    expect(await value("fin_month_top('2027-01-01', 5)")).toMatchObject({ total_positive: 270, refunds: 0 });

    const balances = await value<{ account_id: string; balance: number }[]>('fin_account_balances()');
    expect(Object.fromEntries(balances.map((row) => [row.account_id, row.balance]))).toEqual({
      // Debt: 200 - 50 + 120 of dollars.
      [data.card]: 1270,
      // Paid once, though both banks told.
      [data.card2]: 700,
      [data.savings]: 1010,
      [data.debit]: 1150,
      [data.cash]: 1040,
    });
  });
});

/**
 * Anyone can make PayPal send a genuine email with a subject and a body they wrote, with a
 * right card ending too, and in dollars when the bank tells pesos: it never counts.
 */
describe('a PayPal notice', () => {
  const paypal = (over: Item = {}) =>
    item({ bank: 'PayPal', merchant: 'Comercio Ajeno', received_at: '2027-01-05T09:01:00-04:00', ...over });
  const value = async <T>(db: PGlite, call: string) =>
    (await run<{ v: T }>(db, a, `select public.${call} as v`)).rows[0]!.v;
  const summary = (db: PGlite) => value<{ spent: number; held: number }>(db, "fin_month_summary('2027-01-01')");
  const balances = (db: PGlite) => value<{ account_id: string; balance: number }[]>(db, 'fin_account_balances()');

  async function noted(db: PGlite, account: string) {
    await insert(db, 'fin_balances', {
      user_id: USER_A,
      account_id: account,
      currency: 'DOP',
      amount: 1000,
      noted_at: '2027-01-01T00:00:00-04:00',
    });
  }

  it.each([
    ['purchase', '1111'],
    ['purchase', '9999'],
    ['purchase', null],
    ['refund', '1111'],
    ['refund', '9999'],
    ['refund', null],
  ])('holds a %s with the ending %j, out of totals, balances and charts', async (kind, ending) => {
    const { db, data } = context();
    await noted(db, data.card);
    const before = await balances(db);
    const sent = paypal({ kind, ending });
    expect(await ingest(db, [sent])).toMatchObject({ saved: 1, pending: 1 });
    const movement = await of(db, sent);
    expect(movement).toMatchObject({ status: 'held', account_id: ending === '1111' ? data.card : null });
    expect(movement.review).toContain('paypal');
    expect(await summary(db)).toMatchObject({ spent: 0, held: 1 });
    expect(await value(db, "fin_month_comparison('2027-01-01')")).toMatchObject({ current_total: 0 });
    expect(await value(db, "fin_month_top('2027-01-01', 5)")).toMatchObject({ total_positive: 0, refunds: 0 });
    expect(await balances(db)).toEqual(before);
  });

  it.each(['paypal', 'PAYPAL '])('knows the bank written as %j', async (bank) => {
    const { db } = context();
    expect(await one(db, { bank })).toMatchObject({ status: 'held' });
  });

  it.each(['transfer', 'card_payment', 'withdrawal', 'income'])('of kind %s is not understood', async (kind) => {
    const { db } = context();
    const sent = paypal({ kind, ending: '4444', to_ending: '3333' });
    expect(await ingest(db, [sent])).toMatchObject({ saved: 0, pending: 1 });
    expect(await movements(db)).toEqual([]);
    expect(await states(db)).toEqual(['unread']);
    expect(await ingest(db, [sent])).toMatchObject({ saved: 0, repeated: 1, pending: 1 });
  });

  it.each([
    ['DOP', '100.00', 'before'],
    ['DOP', '100.00', 'after'],
    ['USD', '1.70', 'before'],
    ['USD', '1.70', 'after'],
  ])('in %s %s does not stop what the bank told %s it from counting once', async (currency, amount, order) => {
    const { db, data } = context();
    await noted(db, data.card);
    const bank = at('09:00', { merchant: 'Comercio Ajeno' });
    const other = paypal({ currency, amount });
    for (const sent of order === 'before' ? [bank, other] : [other, bank]) await ingest(db, [sent]);
    expect(await of(db, bank)).toMatchObject({ status: 'counted', account_id: data.card, duplicate_of: null });
    expect(await of(db, other)).toMatchObject({ status: 'held' });
    expect(await summary(db)).toMatchObject({ spent: 100, held: 1 });
    expect(await balances(db)).toEqual([expect.objectContaining({ account_id: data.card, balance: 1100 })]);
  });

  it('doubles nothing when it repeats or the batch is sent again', async () => {
    const { db } = context();
    const batch = [paypal(), paypal()];
    expect(await ingest(db, batch)).toMatchObject({ saved: 2 });
    const first = await everything(db);
    expect(first.movements.map((m) => m.status)).toEqual(['held', 'held']);
    expect(await ingest(db, batch)).toMatchObject({ saved: 0 });
    expect(await everything(db)).toEqual(first);
    expect(await summary(db)).toMatchObject({ spent: 0, held: 2 });
  });

  it('gives nothing to a later refund of its merchant', async () => {
    const { db, data } = context();
    await ingest(db, [paypal()]);
    await db.query('update public.fin_movements set category_id = $1, own_percent = 50', [data.fun]);
    expect(await one(db, { kind: 'refund', merchant: 'Comercio Ajeno' })).toMatchObject({
      category_id: null,
      own_percent: 100,
    });
  });

  it('stays held when its category changes, also for always', async () => {
    const { db, data } = context();
    const held = await one(db, { bank: 'PayPal', merchant: 'Comercio Ajeno' });
    await run(db, a, 'select public.fin_set_movement_category($1, $2, $3)', [held.id, data.fun, true]);
    expect(await movements(db)).toMatchObject([{ status: 'held', category_id: data.fun, review: ['paypal'] }]);
    expect(await summary(db)).toMatchObject({ spent: 0, held: 1 });
  });
});

/** The bank of a card names the account that paid it, and PayPal the card: both of other banks. */
describe('an ending of another bank', () => {
  const balances = async (db: PGlite) =>
    (await run<{ v: { account_id: string; balance: number }[] }>(db, a, 'select public.fin_account_balances() as v'))
      .rows[0]!.v;

  it.each(['purchase', 'refund', 'transfer', 'withdrawal', 'income'])(
    'leaves the origin of a %s unknown, and moves nothing of it',
    async (kind) => {
      const { db, data } = context();
      await insert(db, 'fin_balances', {
        user_id: USER_A,
        account_id: data.debit2,
        currency: 'DOP',
        amount: 1000,
        noted_at: '2027-01-01T00:00:00-04:00',
      });
      expect(await one(db, { kind, ending: '5555' })).toMatchObject({ account_id: null, ending: '5555' });
      expect(await balances(db)).toEqual([expect.objectContaining({ account_id: data.debit2, balance: 1000 })]);
    },
  );

  it.each(['purchase', 'refund'])('counts that %s all the same, with its reason', async (kind) => {
    const { db } = context();
    expect(await one(db, { kind, ending: '0014' })).toMatchObject({
      status: 'counted',
      review: expect.arrayContaining(['unknown_ending']),
    });
  });

  it('may be the destination of a transfer', async () => {
    const { db, data } = context();
    expect(await one(db, { kind: 'transfer', ending: '4444', to_ending: '0014' })).toMatchObject({
      account_id: data.debit,
      to_account_id: data.card2,
    });
  });

  const paid = { kind: 'card_payment', bank: 'Banco Dos', ending: '4444', to_ending: '0014', merchant: 'Abono' };

  it('is the origin of a card payment', async () => {
    const { db, data } = context();
    expect(await one(db, paid)).toMatchObject({ account_id: data.debit, to_account_id: data.card2, review: [] });
  });

  it('is not the origin of a card payment when two other banks share it', async () => {
    const { db, data } = context();
    await insert(db, 'fin_account_endings', { user_id: USER_A, account_id: data.savings, ending: '7000' });
    await insert(db, 'fin_account_endings', { user_id: USER_A, account_id: data.cash, ending: '7000' });
    expect(await one(db, { ...paid, ending: '7000' })).toMatchObject({ account_id: null });
  });
});

/** The bank of an account is typed by hand; the script names it one way. */
describe('the bank of an account, as written', () => {
  const owed = async (db: PGlite, account: string) =>
    (
      await run<{ v: { account_id: string; balance: number }[] }>(db, a, 'select public.fin_account_balances() as v')
    ).rows[0]!.v.find((row) => row.account_id === account)!.balance;

  /** A card of this bank with an ending that no other has, and its purchase told by the script. */
  async function bought(db: PGlite, written: string, told: string) {
    const card = await insert(db, 'fin_accounts', { user_id: USER_A, name: 'Otra', bank: written, kind: 'credit' });
    await insert(db, 'fin_account_endings', { user_id: USER_A, account_id: card, ending: '6060' });
    await insert(db, 'fin_balances', {
      user_id: USER_A,
      account_id: card,
      currency: 'DOP',
      amount: 1000,
      noted_at: '2027-01-01T00:00:00-04:00',
    });
    const movement = await one(db, { bank: told, ending: '6060' });
    return { movement, card, balance: await owed(db, card) };
  }

  it.each([
    ['Banco Popular', 'Popular'],
    ['Popular', 'Popular'],
    ['banco  popular dominicano', 'Popular'],
    ['Banco de Popular', 'Popular'],
    ['Banco Santa Cruz', 'Santacruz'],
    ['Santa Cruz', 'Santacruz'],
    ['SANTACRUZ', 'Santacruz'],
    ['Banesco', 'Banesco'],
    ['Banco Banésco', 'Banesco'],
  ])('%j is the bank %s', async (written, told) => {
    const { db } = context();
    const { movement, card, balance } = await bought(db, written, told);
    expect(movement).toMatchObject({ account_id: card, review: [] });
    expect(balance).toBe(1100);
  });

  it.each([
    ['Banco Popular', 'Banesco'],
    ['Banesco', 'Popular'],
    ['Otro Popular', 'Popular'],
    ['', 'Popular'],
    ['Banco', 'Popular'],
    ['Popular', ''],
  ])('%j is not the bank %j', async (written, told) => {
    const { db } = context();
    const { movement, balance } = await bought(db, written, told);
    // An empty bank of a notice cannot be used, so it makes no movement at all.
    expect(movement?.account_id ?? null).toBeNull();
    expect(balance).toBe(1000);
  });
});

/**
 * Money counted once. Every account starts at 1000 and every notice is of 100, so
 * a balance says how many times a payment counted.
 */
describe('one payment told by several notices', () => {
  const ACCOUNTS = ['card', 'card2', 'savings', 'debit', 'debit2', 'cash'] as const;
  type Balances = Partial<Record<(typeof ACCOUNTS)[number], number>>;

  async function balances(db: PGlite): Promise<Record<string, number>> {
    const { rows } = await run<{ v: { account_id: string; balance: number }[] }>(
      db,
      a,
      'select public.fin_account_balances() as v',
    );
    const { data } = context();
    return Object.fromEntries(ACCOUNTS.map((k) => [k, rows[0]!.v.find((r) => r.account_id === data[k])!.balance]));
  }
  const expected = (changed: Balances) => ({
    ...Object.fromEntries(ACCOUNTS.map((k) => [k, 1000])),
    ...changed,
  });

  async function start(db: PGlite) {
    const { data } = context();
    for (const k of ACCOUNTS) {
      await insert(db, 'fin_balances', {
        user_id: USER_A,
        account_id: data[k],
        currency: 'DOP',
        amount: 1000,
        noted_at: '2027-01-01T00:00:00-04:00',
      });
    }
    await insert(db, 'fin_settings', { user_id: USER_A, holder_name: 'Persona Inventada' });
  }

  const orders = <T>(list: T[]): T[][] =>
    list.length < 2 ? [list] : list.flatMap((x, i) => orders(list.filter((_, j) => j !== i)).map((o) => [x, ...o]));

  interface Outcome {
    /** Status and reasons of each movement, in any order. */
    movements: string[];
    balances: Balances;
  }

  const outcome = async (db: PGlite) => ({
    movements: (await movements(db)).map((m) => [m.status, ...m.review].join(' ')).sort(),
    balances: await balances(db),
  });

  /** Every way to cut the list into consecutive readings. */
  const splits = <T>(list: T[]): T[][][] =>
    list.length < 2
      ? [[list]]
      : splits(list.slice(1)).flatMap(([first, ...rest]) => [
          [[list[0]!], first!, ...rest],
          [[list[0]!, ...first!], ...rest],
        ]);

  /** A reading is taken in the order the emails arrived, whatever the order of the list. */
  const arrived = (batch: Item[]) =>
    [...batch].sort((x, y) => String(x.received_at).localeCompare(String(y.received_at)));

  /**
   * Sends the notices in every order and cut into readings in every way, each
   * from scratch. `want` gets the order in which they were taken.
   */
  async function everyOrder(notices: Item[], want: (taken: Item[]) => Outcome, prepare?: () => Promise<unknown>) {
    const { db } = context();
    await start(db);
    await prepare?.();
    for (const order of orders(notices)) {
      for (const batches of splits(order)) {
        await db.exec('savepoint one_order');
        for (const batch of batches) await ingest(db, batch);
        const { movements: listed, balances: changed } = want(batches.flatMap(arrived));
        const label = batches.map((batch) => batch.map((n) => n.email_id).join(' and ')).join(', then ');
        expect(await outcome(db), label).toEqual({ movements: [...listed].sort(), balances: expected(changed) });
        await db.exec('rollback to savepoint one_order; release savepoint one_order');
      }
    }
  }

  const transfer = (time: string, over: Item = {}) =>
    at(time, { kind: 'transfer', ending: '4444', to_ending: '0014', merchant: 'Pago', ...over });
  const payment = (time: string, over: Item = {}) =>
    at(time, { kind: 'card_payment', bank: 'Banco Dos', ending: null, to_ending: '0014', merchant: 'Abono', ...over });
  /** A holder-name transfer whose notice names no destination. */
  const unnamed = (time: string, over: Item = {}) =>
    transfer(time, { to_ending: null, merchant: 'Persona Inventada', ...over });

  const once = { movements: ['counted'], balances: { debit: 900, card2: 900 } };
  const HELD = 'held duplicate';

  it.each(['0014', '2020'])('takes the card itself named as origin (%s) for no origin', async (ending) => {
    const { db, data } = context();
    await insert(db, 'fin_account_endings', { user_id: USER_A, account_id: data.card2, ending: '2020' });
    await everyOrder([transfer('10:00'), payment('10:05', { ending })], () => once);
    await ingest(db, [payment('12:00', { ending })]);
    expect(await movements(db)).toMatchObject([{ account_id: null, ending: null, to_account_id: data.card2 }]);
  });

  it('does not add debt to a card named as origin whose ending two banks share', async () => {
    const { db, data } = context();
    await start(db);
    await insert(db, 'fin_account_endings', { user_id: USER_A, account_id: data.card, ending: '0014' });
    await ingest(db, [payment('10:05', { ending: '0014' })]);
    expect(await outcome(db)).toEqual({ movements: ['counted unknown_ending'], balances: expected({}) });
  });

  it('does the same with an unregistered ending on both sides', async () => {
    const { db } = context();
    expect(await one(db, { kind: 'card_payment', ending: '7777', to_ending: '7777' })).toMatchObject({
      ending: null,
      to_ending: '7777',
    });
  });

  it('holds the second notice of one bank when a side is missing', async () => {
    const pay = transfer('10:00', { to_ending: '1111' });
    const receipt = payment('10:01', { bank: 'Banco Uno', to_ending: '1111' });
    await everyOrder([pay, receipt], (order) => ({
      movements: ['counted', HELD],
      balances: { card: 900, debit: order[0] === pay ? 900 : 1000 },
    }));
  });

  it('holds a second notice of the bank that receives, joined or not', async () => {
    await everyOrder([transfer('10:00'), payment('10:05'), payment('10:06')], () => ({
      movements: ['counted', HELD],
      balances: { debit: 900, card2: 900 },
    }));
  });

  it('holds a second notice of the bank that pays, joined or not', async () => {
    await everyOrder([transfer('10:00'), transfer('10:01'), payment('10:05')], () => ({
      movements: ['counted', HELD],
      balances: { debit: 900, card2: 900 },
    }));
  });

  it('compares with the day of the notice of that bank, not of the joined movement', async () => {
    const next = { occurred_on: '2027-01-06', received_at: '2027-01-06T10:00:00-04:00' };
    const later = { occurred_on: '2027-01-06', received_at: '2027-01-06T10:01:00-04:00' };
    const { db } = context();
    await start(db);
    await ingest(db, [transfer('10:00')]);
    await ingest(db, [payment('10:00', next)]);
    await ingest(db, [payment('10:00', later)]);
    expect(await outcome(db)).toEqual({
      movements: ['counted', HELD],
      balances: expected({ debit: 900, card2: 900 }),
    });
  });

  it.each(['4444', '9999'])('holds it when the origins %s and 8888 disagree over an unregistered ending', async (ending) => {
    const pay = transfer('10:00', { ending });
    const receipt = payment('10:05', { ending: '8888' });
    await everyOrder([pay, receipt], (order) => ({
      movements: ['counted', HELD],
      balances: { card2: 900, debit: ending === '4444' && order[0] === pay ? 900 : 1000 },
    }));
  });

  it('holds it when the destinations disagree over an unregistered ending', async () => {
    const pay = transfer('10:00', { to_ending: '7777', merchant: 'Persona Inventada' });
    const receipt = payment('10:05', { ending: '4444' });
    await everyOrder([pay, receipt], (order) =>
      order[0] === pay
        ? { movements: ['held unknown_destination', HELD], balances: {} }
        : { movements: ['counted', 'held unknown_destination duplicate'], balances: { debit: 900, card2: 900 } },
    );
  });

  it('keeps two payments from two known accounts', async () => {
    await everyOrder([transfer('10:00'), payment('10:05', { ending: '5555' })], () => ({
      movements: ['counted', 'counted'],
      balances: { debit: 900, debit2: 900, card2: 800 },
    }));
  });

  it('stays held while neither notice knows the destination', async () => {
    await everyOrder([unnamed('10:00'), payment('10:05', { to_ending: '7777' })], () => ({
      movements: ['held unknown_destination unknown_ending'],
      balances: {},
    }));
  });

  it('counts once one notice knows the destination', async () => {
    await everyOrder([unnamed('10:00'), payment('10:05')], () => once);
  });

  it.each<[string, Item]>([
    ['another amount', { amount: '101' }],
    ['another currency', { currency: 'USD' }],
  ])('are two movements with %s', async (_name, over) => {
    // Two dollars are 6000 pesos at the rate of the month.
    const paid = over.amount ? 101 : 6000;
    await everyOrder([transfer('10:00'), payment('10:05', over)], () => ({
      movements: ['counted', 'counted'],
      balances: { debit: 900, card2: 900 - paid },
    }));
  });

  it.each<[string, Item, Item, Balances]>([
    ['destinations', { to_ending: '3333' }, {}, { debit: 900, savings: 1100, card2: 900 }],
    ['origins', {}, { ending: '5555' }, { debit: 900, debit2: 900, card2: 800 }],
    ['unregistered destinations', { to_ending: '8888', merchant: 'Persona Inventada' }, { to_ending: '7777' }, {}],
    ['the same account on both ends', { to_ending: null, merchant: 'Persona Inventada' }, { to_ending: '4444' }, {}],
  ])('are two movements with contradictory %s', async (name, payer, receiver, changed) => {
    const review: Record<string, string[]> = {
      'unregistered destinations': ['held unknown_destination', 'counted unknown_ending'],
      'the same account on both ends': ['held unknown_destination', 'counted'],
    };
    await everyOrder([transfer('10:00', payer), payment('10:05', receiver)], () => ({
      movements: review[name] ?? ['counted', 'counted'],
      balances: name === 'the same account on both ends' ? { debit: 1100 } : changed,
    }));
  });

  it.each(['payer first', 'receiver first'])('does not bring back a discarded payment, %s', async (order) => {
    const { db } = context();
    await start(db);
    const [first, second] =
      order === 'payer first' ? [transfer('10:00'), payment('10:05')] : [payment('10:05'), transfer('10:00')];
    await ingest(db, [first]);
    await db.query("update public.fin_movements set status = 'discarded'");
    const before = await movements(db);
    expect(await ingest(db, [second])).toMatchObject({ saved: 1, pending: 0 });
    expect(await movements(db)).toEqual(before);
    expect((await emails(db)).map((e) => e.movement_id)).toEqual([before[0]!.id, before[0]!.id]);
    expect(await balances(db)).toEqual(expected({}));
  });

  it.each(['with its reason', 'resolved'])('lets a discarded copy %s absorb nothing', async (how) => {
    const { db } = context();
    await start(db);
    await ingest(db, [transfer('10:00'), transfer('10:01'), payment('10:05')]);
    await db.query("update public.fin_movements set status = 'discarded' where duplicate_of is not null");
    if (how === 'resolved') await db.query("update public.fin_movements set review = '{}'");
    await ingest(db, [payment('12:00')]);
    expect(await outcome(db)).toMatchObject({
      balances: expected({ debit: 900, card2: 800 }),
    });
    expect((await movements(db)).map((m) => m.status).sort()).toEqual(['counted', 'counted', 'discarded']);
  });

  it.each<[string, Item, Item]>([
    ['cards', { bank: 'Banco Uno', to_ending: '0014' }, { bank: 'Banco Uno', to_ending: '1111' }],
    ['unregistered cards', { to_ending: '7777' }, { to_ending: '8888' }],
  ])('never takes payments to two %s for copies', async (name, first, second) => {
    const unknown = name === 'cards' ? 'counted' : 'counted unknown_ending';
    await everyOrder([payment('10:00', first), payment('10:01', second)], () => ({
      movements: [unknown, unknown],
      balances: name === 'cards' ? { card: 900, card2: 900 } : {},
    }));
  });

  it('never takes transfers to two own accounts for copies', async () => {
    await everyOrder([transfer('10:00'), transfer('10:01', { to_ending: '3333' })], () => ({
      movements: ['counted', 'counted'],
      balances: { debit: 800, card2: 900, savings: 1100 },
    }));
  });

  it.each<[string, Item]>([
    ['purchases', {}],
    ['refunds', { kind: 'refund' }],
    ['transfers to people', { kind: 'transfer', to_ending: '9999' }],
  ])('keeps two %s of different merchants minutes apart', async (_name, over) => {
    const { db } = context();
    await ingest(db, [at('10:00', { ...over, merchant: 'Colmado Uno' }), at('10:05', { ...over, merchant: 'Colmado Dos' })]);
    expect((await movements(db)).map((m) => m.status)).toEqual(['counted', 'counted']);
  });

  it.each<[string, string, Item]>([
    ['the same merchant written differently', 'COLMADO  ÚNO', {}],
    ['a notice without merchant', '', {}],
    ['another merchant told by another bank', 'Colmado Dos', { bank: 'PayPal' }],
  ])('still holds %s', async (_name, merchant, over) => {
    const { db } = context();
    await ingest(db, [at('10:00'), at('10:05', { ...over, merchant })]);
    expect((await movements(db)).map((m) => m.status).sort()).toEqual(['counted', 'held']);
  });

  it('holds the second notice of one bank that names an unregistered origin', async () => {
    const pay = transfer('10:00', { to_ending: '1111' });
    const receipt = payment('10:01', { bank: 'Banco Uno', ending: '8888', to_ending: '1111' });
    await everyOrder([pay, receipt], (taken) => ({
      movements: ['counted', HELD],
      balances: { card: 900, debit: taken[0] === pay ? 900 : 1000 },
    }));
  });

  it('holds it too after the two banks were joined', async () => {
    const pay = transfer('10:00', { to_ending: '1111' });
    const receipt = payment('10:05', { to_ending: '1111' });
    const again = payment('10:06', { ending: '8888', to_ending: '1111' });
    await everyOrder([pay, receipt, again], (taken) =>
      taken[0] === again
        ? { movements: ['counted', HELD, HELD], balances: { card: 900 } }
        : { movements: ['counted', HELD], balances: { card: 900, debit: 900 } },
    );
  });

  it('keeps two payments of one bank from two unregistered origins', async () => {
    const paid = (time: string, ending: string) => payment(time, { ending, to_ending: '1111' });
    await everyOrder([paid('10:00', '8888'), paid('10:01', '7777')], () => ({
      movements: ['counted', 'counted'],
      balances: { card: 800 },
    }));
  });

  it('keeps two payments of one bank to two unregistered cards from one account', async () => {
    const paid = (time: string, to_ending: string) => payment(time, { ending: '4444', to_ending });
    await everyOrder([paid('10:00', '8888'), paid('10:01', '7777')], () => ({
      movements: ['counted unknown_ending', 'counted unknown_ending'],
      balances: { debit: 800 },
    }));
  });

  const withdrawal = (time: string) => at(time, { kind: 'withdrawal', ending: '4444', merchant: 'Retiro' });

  it.each<[string, Item]>([
    ['the same bank, to an unregistered card', { bank: 'Banco Uno', to_ending: '7777' }],
    ['another bank, to an unregistered card', { to_ending: '7777' }],
    ['the same bank, to no card', { bank: 'Banco Uno', to_ending: null }],
  ])('never takes a withdrawal and a payment for one: %s', async (_name, over) => {
    await everyOrder([withdrawal('10:00'), payment('10:05', { ...over, ending: '4444' })], () => ({
      movements: ['counted', over.to_ending ? 'counted unknown_ending' : 'counted'],
      balances: { debit: 800, cash: 1100 },
    }));
  });

  it('takes once from the origin a payment of a card of another bank, told by that bank alone', async () => {
    await everyOrder([payment('10:00', { ending: '4444' })], () => once);
  });

  it.each(['card_payment', 'transfer'])(
    'takes it once too when the bank of the origin tells its own %s of it',
    async (kind) => {
      await everyOrder([payment('10:00', { ending: '4444' }), transfer('10:05', { kind })], () => once);
    },
  );

  it('holds the second notice of a withdrawal', async () => {
    await everyOrder([withdrawal('10:00'), withdrawal('10:01')], () => ({
      movements: ['counted', HELD],
      balances: { debit: 900, cash: 1100 },
    }));
  });

  describe('after a payment is discarded', () => {
    const P = () => transfer('10:00');
    const R = () => payment('10:05');
    const discard = async (db: PGlite) => db.query("update public.fin_movements set status = 'discarded'");

    it.each<[string, () => Item, (() => Item)[]]>([
      ['the other bank twice', P, [R, () => payment('10:06')]],
      ['the same bank again', P, [() => transfer('10:01')]],
      ['the receiving bank again', R, [() => payment('10:06')]],
      ['the payer twice', R, [P, () => transfer('10:01')]],
    ])('nothing counts when %s tells it', async (_name, gone, again) => {
      const { db } = context();
      await everyOrder(
        again.map((notice) => notice()),
        () => ({
          // The first notice of the other bank is taken in; a repeat is held.
          movements: ['discarded', HELD],
          balances: {},
        }),
        async () => {
          await ingest(db, [gone()]);
          await discard(db);
        },
      );
    });

    it.each<[string, () => Item, () => Item]>([
      ['an unregistered origin', P, () => payment('10:05', { ending: '8888' })],
      ['the discarded origin unregistered', () => payment('10:05', { ending: '8888' }), P],
      [
        'an unregistered destination',
        () => transfer('10:00', { to_ending: '7777', merchant: 'Persona Inventada' }),
        () => payment('10:05', { ending: '4444' }),
      ],
    ])('holds a doubtful notice of the other bank, with %s', async (_name, gone, other) => {
      const { db } = context();
      await start(db);
      await ingest(db, [gone()]);
      await discard(db);
      await ingest(db, [other()]);
      const listed = await movements(db);
      const first = listed.find((m) => m.status === 'discarded')!;
      const second = listed.find((m) => m.id !== first.id);
      expect(listed).toHaveLength(2);
      expect(second).toMatchObject({ status: 'held', duplicate_of: first.id });
      expect(second!.review).toContain('duplicate');
      expect(await balances(db)).toEqual(expected({}));
    });

    it('still counts a purchase told again', async () => {
      const { db } = context();
      await ingest(db, [at('10:00')]);
      await discard(db);
      await ingest(db, [at('10:01')]);
      expect((await movements(db)).map((m) => m.status)).toEqual(['discarded', 'counted']);
    });
  });

  it.each<[string, string | null, string[]]>([
    ['unregistered', '7777', ['unknown_ending']],
    ['of two banks', '6060', ['unknown_ending']],
    ['absent', null, []],
  ])('says so of a paid card %s, and counts it', async (_name, ending, review) => {
    const { db, data } = context();
    for (const account_id of [data.card, data.card2]) {
      await insert(db, 'fin_account_endings', { user_id: USER_A, account_id, ending: '6060' });
    }
    expect(await one(db, { kind: 'card_payment', ending: '4444', to_ending: ending })).toMatchObject({
      status: 'counted',
      review,
    });
  });
});
