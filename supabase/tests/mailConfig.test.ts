import { createHash } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { fails, insert, run, today, useDb, USER_A, USER_B } from './helpers';

const a = { user: USER_A };
const b = { user: USER_B };

const context = useDb(async (db) => {
  await db.query('insert into auth.users (id) values ($1), ($2)', [USER_A, USER_B]);
  // No test depends on the real date: "now" is 2027-01-15T12:00:00Z.
  await today(db, '2027-01-15');
  const category = (user_id: string, name: string, position: number) =>
    insert(db, 'fin_categories', { user_id, name, icon: 'casa', position });
  return {
    food: await category(USER_A, 'Comida', 1),
    fun: await category(USER_A, 'Ocio', 2),
    others: await category(USER_B, 'Comida', 1),
  };
});

async function call<T = string>(db: PGlite, expression: string, params: unknown[] = [], actor = a): Promise<T> {
  const { rows } = await run<{ v: T }>(db, actor, `select public.${expression} as v`, params);
  return rows[0]!.v;
}

async function all<R = Record<string, unknown>>(db: PGlite, sql: string, params: unknown[] = []): Promise<R[]> {
  return (await db.query<R>(sql, params)).rows;
}

const saveRule = (db: PGlite, contains: unknown, category: unknown, id: string | null = null) =>
  call(db, 'fin_save_rule($1, $2, $3)', [id, contains, category]);

const ruleFor = async (db: PGlite, merchant: string, user = USER_A) =>
  (await all<{ v: string | null }>(db, 'select public.fin_rule_for($1, $2) as v', [user, merchant]))[0]!.v;

const rules = (db: PGlite) => all(db, 'select contains, category_id from public.fin_rules order by contains');

describe('fin_normalize', () => {
  const normalize = async (db: PGlite, text: string | null) =>
    (await all<{ v: string | null }>(db, 'select public.fin_normalize($1) as v', [text]))[0]!.v;

  it.each([
    ['Café', 'CAFE'],
    ['CAFE', 'CAFE'],
    // Typed with the accent as a mark of its own.
    ['cafe\u0301', 'CAFE'],
    ['áéíóú ÁÉÍÓÚ üÜ ñÑ', 'AEIOU AEIOU UU NN'],
    ['  zuki \t\n  express\u00a0 ', 'ZUKI EXPRESS'],
    ['Tienda*100%_', 'TIENDA*100%_'],
  ])('turns %j into %j', async (text, expected) => {
    expect(await normalize(context().db, text)).toBe(expected);
  });

  it('keeps null', async () => {
    expect(await normalize(context().db, null)).toBeNull();
  });
});

describe('rules', () => {
  it('are saved trimmed, changed and deleted', async () => {
    const { db, data } = context();
    const id = await saveRule(db, '  Colmado Uno \n', data.food);
    expect(await rules(db)).toEqual([{ contains: 'Colmado Uno', category_id: data.food }]);
    expect(await saveRule(db, 'Cine Dos', data.fun, id)).toBe(id);
    expect(await rules(db)).toEqual([{ contains: 'Cine Dos', category_id: data.fun }]);
    await call(db, 'fin_delete_rule($1)', [id]);
    expect(await rules(db)).toEqual([]);
  });

  it('trims non-breaking spaces too', async () => {
    const { db, data } = context();
    await saveRule(db, '\u00a0 Colmado\u00a0Uno \u00a0\n', data.food);
    expect(await rules(db)).toEqual([{ contains: 'Colmado\u00a0Uno', category_id: data.food }]);
  });

  it.each(['', ' ', 'a', ' a\t\t', '\u00a0a\u00a0', 'a\u0301', 'x'.repeat(61)])('refuses the text %j', async (contains) => {
    const { db, data } = context();
    await fails(db, a, "select public.fin_save_rule(null, $1, $2)", [contains, data.food], '23514', 'fin_rules');
  });

  it('accepts 2 and 60 characters', async () => {
    const { db, data } = context();
    await saveRule(db, 'ab', data.food);
    await saveRule(db, 'x'.repeat(60), data.food);
    expect(await rules(db)).toHaveLength(2);
  });

  it('refuses a text that only differs in case, accents or spaces', async () => {
    const { db, data } = context();
    await saveRule(db, 'Café  Uno', data.food);
    await fails(db, a, "select public.fin_save_rule(null, 'CAFE UNO', $1)", [data.fun], '23505', 'fin_rules');
    // Another account may use it.
    await call(db, "fin_save_rule(null, 'CAFE UNO', $1)", [data.others], b);
  });

  it('keeps one while it is saved again with its own text', async () => {
    const { db, data } = context();
    const id = await saveRule(db, 'Café', data.food);
    await saveRule(db, 'CAFE', data.fun, id);
    expect(await rules(db)).toEqual([{ contains: 'CAFE', category_id: data.fun }]);
  });

  it('refuses a missing, foreign or archived category', async () => {
    const { db, data } = context();
    const sql = "select public.fin_save_rule(null, 'Colmado', $1)";
    await fails(db, a, sql, [null], 'P0001', 'not_found');
    await fails(db, a, sql, [data.others], 'P0001', 'not_found');
    await call(db, 'fin_archive_category($1, true)', [data.food]);
    await fails(db, a, sql, [data.food], 'P0001', 'category_archived');
  });

  it('does not let another account change or delete one', async () => {
    const { db, data } = context();
    const id = await saveRule(db, 'Colmado', data.food);
    await fails(db, b, "select public.fin_save_rule($1, 'Otro', $2)", [id, data.others], 'P0001', 'not_found');
    await fails(db, b, 'select public.fin_delete_rule($1)', [id], 'P0001', 'not_found');
    expect((await run(db, b, 'select * from public.fin_rules')).rows).toEqual([]);
    expect(await rules(db)).toEqual([{ contains: 'Colmado', category_id: data.food }]);
  });

  it('leaves the movements as they were when deleted', async () => {
    const { db, data } = context();
    const id = await saveRule(db, 'Colmado', data.food);
    await insert(db, 'fin_movements', {
      user_id: USER_A,
      occurred_on: '2027-01-03',
      type: 'expense',
      merchant: 'Colmado',
      amount: 10,
      currency: 'DOP',
      category_id: data.food,
    });
    const before = await all(db, 'select * from public.fin_movements');
    await call(db, 'fin_delete_rule($1)', [id]);
    expect(await all(db, 'select * from public.fin_movements')).toEqual(before);
  });
});

describe('fin_rule_for', () => {
  it('takes the longest text contained in the merchant, ignoring case and accents', async () => {
    const { db, data } = context();
    await saveRule(db, 'zuki', data.food);
    await saveRule(db, 'Zuki Éxpress', data.fun);
    expect(await ruleFor(db, 'PAGO ZUKI  EXPRESS 123')).toBe(data.fun);
    expect(await ruleFor(db, 'Zuki viaje')).toBe(data.food);
    expect(await ruleFor(db, 'Colmado')).toBeNull();
    expect(await ruleFor(db, '')).toBeNull();
  });

  it.each([
    ['A*B', 'PAGO A*B', 'PAGO AXXB'],
    ['10%', 'TIENDA 10% DOS', 'TIENDA 100 DOS'],
    ['A_B', 'A_B', 'AXB'],
    ['A\\B', 'A\\B', 'AB'],
    ['(A.B)', 'X (A.B)', 'X AXB'],
  ])('reads %j literally', async (contains, matching, other) => {
    const { db, data } = context();
    await saveRule(db, contains, data.food);
    expect(await ruleFor(db, matching)).toBe(data.food);
    expect(await ruleFor(db, other)).toBeNull();
  });

  it('skips the rules of an archived category until it is restored', async () => {
    const { db, data } = context();
    await saveRule(db, 'zuki', data.food);
    await saveRule(db, 'zuki express', data.fun);
    await call(db, 'fin_archive_category($1, true)', [data.fun]);
    expect(await ruleFor(db, 'ZUKI EXPRESS')).toBe(data.food);
    await call(db, 'fin_archive_category($1, false)', [data.fun]);
    expect(await ruleFor(db, 'ZUKI EXPRESS')).toBe(data.fun);
  });

  it('uses only the rules of that user, and no client can call it', async () => {
    const { db, data } = context();
    await saveRule(db, 'colmado', data.food);
    expect(await ruleFor(db, 'Colmado', USER_B)).toBeNull();
    await fails(db, a, 'select public.fin_rule_for($1, $2)', [USER_A, 'x'], '42501', 'permission denied');
  });
});

describe('fin_lock_user', () => {
  const locks = async (db: PGlite) => (await all(db, "select 1 from pg_locks where locktype = 'advisory'")).length;

  it('takes the same lock as the changes of that user', async () => {
    const { db } = context();
    await db.query('select public.fin_lock_user($1)', [USER_A]);
    expect(await locks(db)).toBe(1);
    await call(db, 'fin_start()');
    expect(await locks(db)).toBe(1);
    await db.query('select public.fin_lock_user($1)', [USER_B]);
    expect(await locks(db)).toBe(2);
  });

  it('refuses no user, and no client can call it', async () => {
    const { db } = context();
    await fails(db, 'superuser', 'select public.fin_lock_user(null)', [], 'P0001', 'not_found');
    await fails(db, a, 'select public.fin_lock_user($1)', [USER_B], '42501', 'permission denied');
  });
});

describe('settings', () => {
  const settingsFor = async (db: PGlite, user: string) =>
    (
      await all(
        db,
        `select user_id, payroll_amount, high_amount, holder_name, capture_from::text, summary_email
           from public.fin_settings_for($1)`,
        [user],
      )
    )[0];
  const save = 'select public.fin_save_settings($1, $2, $3, $4)';
  const DEFAULTS = {
    user_id: USER_A,
    payroll_amount: null,
    high_amount: '10000.00',
    holder_name: '',
    capture_from: '2027-01-01',
    summary_email: true,
  };

  it('gives the defaults without a row, the same a new row takes', async () => {
    const { db } = context();
    expect(await settingsFor(db, USER_A)).toEqual(DEFAULTS);
    await insert(db, 'fin_settings', { user_id: USER_A });
    expect(await settingsFor(db, USER_A)).toEqual(DEFAULTS);
  });

  it('saves and replaces them, without touching capture_from', async () => {
    const { db } = context();
    await run(db, a, save, ['1234.50', '500', '  Persona Inventada ', false]);
    expect(await settingsFor(db, USER_A)).toEqual({
      ...DEFAULTS,
      payroll_amount: '1234.50',
      high_amount: '500.00',
      holder_name: 'Persona Inventada',
      summary_email: false,
    });
    await db.query("update public.fin_settings set capture_from = '2027-03-01'");
    await run(db, a, save, [null, '700', '', true]);
    expect(await settingsFor(db, USER_A)).toEqual({ ...DEFAULTS, high_amount: '700.00', capture_from: '2027-03-01' });
    expect((await run(db, b, 'select * from public.fin_settings')).rows).toEqual([]);
  });

  it('trims the holder name, non-breaking spaces too', async () => {
    const { db } = context();
    await run(db, a, save, [null, '1', '\u00a0\t Persona\u00a0Inventada\u00a0 \r\n', true]);
    expect((await settingsFor(db, USER_A))?.holder_name).toBe('Persona\u00a0Inventada');
  });

  it.each(['NaN', '-1', '0'])('refuses %s as an amount', async (amount) => {
    const { db } = context();
    const [code, message] = amount === 'NaN' ? ['P0001', 'invalid_amount'] : ['23514', 'fin_settings'];
    await fails(db, a, save, [amount, '1', '', true], code, message);
    await fails(db, a, save, [null, amount, '', true], code, message);
  });

  it.each([
    [null, '', true],
    ['1', null, true],
    ['1', '', null],
  ])('requires high, holder and summary: %j %j %j', async (high, holder, summary) => {
    const { db } = context();
    await fails(db, a, save, [null, high, holder, summary], '23502', 'fin_settings');
  });
});

describe('the ingest key', () => {
  const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
  const stored = (db: PGlite) => all(db, 'select * from public.fin_ingest_keys order by user_id');

  it('is returned once and only its hash is stored', async () => {
    const { db } = context();
    const key = await call(db, 'fin_create_ingest_key()');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(await stored(db)).toEqual([
      { user_id: USER_A, key_hash: sha256(key), created_at: new Date('2027-01-15T12:00:00Z') },
    ]);
  });

  it('is replaced by a new one', async () => {
    const { db } = context();
    const first = await call(db, 'fin_create_ingest_key()');
    const other = await call(db, 'fin_create_ingest_key()', [], b);
    const second = await call(db, 'fin_create_ingest_key()');
    expect(second).not.toBe(first);
    expect(await stored(db)).toMatchObject([{ key_hash: sha256(second) }, { key_hash: sha256(other) }]);
  });

  it('is removed by revoking it, only for the caller', async () => {
    const { db } = context();
    await call(db, 'fin_create_ingest_key()');
    const other = await call(db, 'fin_create_ingest_key()', [], b);
    await run(db, a, 'select public.fin_revoke_ingest_key()');
    expect(await stored(db)).toMatchObject([{ key_hash: sha256(other) }]);
  });
});

const NONE_UNREAD = { unread_total: 0, unread_recent: false, unread: [] };

describe('the notices not understood, in fin_mail_status', () => {
  type Status = { unread_total: number; unread_recent: boolean; unread: { bank: string; received_at: string }[] };
  const status = (db: PGlite, actor = a) => call<Status>(db, 'fin_mail_status()', [], actor);
  let sent = 0;
  /** A notice that arrived this long before the pinned "now". */
  const email = (db: PGlite, days: number, over: Record<string, unknown> = {}) =>
    insert(db, 'fin_emails', {
      user_id: USER_A,
      email_id: `aviso-${++sent}`,
      position: 0,
      bank: 'Banco Uno',
      received_at: new Date(Date.parse('2027-01-15T12:00:00Z') - days * 86_400_000).toISOString(),
      state: 'unread',
      ...over,
    });

  it('counts those of the last 30 days, with the bank and the arrival only', async () => {
    const { db } = context();
    await email(db, 29, { bank: 'Banco Dos' });
    await email(db, 31);
    await email(db, 1, { state: 'skipped' });
    const found = await status(db);
    expect(found.unread_total).toBe(1);
    expect(found.unread).toEqual([{ bank: 'Banco Dos', received_at: expect.any(String) }]);
    expect(new Date(found.unread[0]!.received_at).toISOString()).toBe('2026-12-17T12:00:00.000Z');
    expect(found.unread_recent).toBe(false);
  });

  it.each([
    [7, true],
    [7.01, false],
  ])('says whether any arrived in the last 7 days: %s days ago is %s', async (days, recent) => {
    const { db } = context();
    await email(db, days);
    expect((await status(db)).unread_recent).toBe(recent);
  });

  it('gives the 20 most recent and the total of them all', async () => {
    const { db } = context();
    for (let days = 0; days < 23; days++) await email(db, days, { bank: `Banco ${days}` });
    const found = await status(db);
    expect(found.unread_total).toBe(23);
    expect(found.unread.map((n) => n.bank)).toEqual(Array.from({ length: 20 }, (_, i) => `Banco ${i}`));
  });

  it('shows none of another account', async () => {
    const { db } = context();
    await email(db, 1);
    expect(await status(db, b)).toMatchObject(NONE_UNREAD);
  });
});

describe('fin_mail_status', () => {
  const status = (db: PGlite, actor = a) => call<Record<string, unknown>>(db, 'fin_mail_status()', [], actor);
  /** A moment this long before the pinned "now". */
  const ago = (hours: number, seconds = 0) =>
    new Date(Date.parse('2027-01-15T12:00:00Z') - (hours * 3600 + seconds) * 1000).toISOString();
  const key = (db: PGlite, created: string) =>
    insert(db, 'fin_ingest_keys', { user_id: USER_A, key_hash: 'a'.repeat(64), created_at: created });
  const reading = (db: PGlite, read: string | null, email: string | null) =>
    insert(db, 'fin_readings', { user_id: USER_A, last_read_at: read, last_email_at: email });
  const time = (value: unknown) => new Date(value as string).toISOString();

  it('is all false without a key, however old the readings', async () => {
    const { db } = context();
    const off = { connected: false, late: false, silent: false, ...NONE_UNREAD };
    expect(await status(db)).toEqual({ ...off, last_read_at: null, last_email_at: null });
    await reading(db, ago(100), ago(100));
    const result = await status(db);
    expect(result).toMatchObject(off);
    expect(time(result.last_read_at)).toBe(ago(100));
  });

  it.each([
    [ago(3), false],
    [ago(3, 1), true],
  ])('counts "late" from the key while there is no reading: %s', async (created, late) => {
    const { db } = context();
    await key(db, created);
    expect(await status(db)).toEqual({
      connected: true,
      late,
      silent: false,
      ...NONE_UNREAD,
      last_read_at: null,
      last_email_at: null,
    });
  });

  it.each([
    [ago(3), false],
    [ago(3, 1), true],
  ])('is late more than 3 hours after the last reading: %s', async (read, late) => {
    const { db } = context();
    await key(db, ago(500));
    await reading(db, read, ago(1));
    expect(await status(db)).toMatchObject({ late, silent: false });
  });

  it.each([
    [ago(48), false],
    [ago(48, 1), true],
  ])('is silent more than 48 hours after the last email: %s', async (email, silent) => {
    const { db } = context();
    await key(db, ago(500));
    await reading(db, ago(1), email);
    const result = await status(db);
    expect(result).toMatchObject({ late: false, silent });
    expect(time(result.last_email_at)).toBe(email);
  });

  it('is silent counting from the key while no email has arrived', async () => {
    const { db } = context();
    await key(db, ago(49));
    await reading(db, ago(1), null);
    expect(await status(db)).toMatchObject({ late: false, silent: true });
  });

  it('gives a new key its time before old readings count', async () => {
    const { db } = context();
    await reading(db, ago(100), ago(100));
    await call(db, 'fin_create_ingest_key()');
    expect(await status(db)).toMatchObject({ connected: true, late: false, silent: false });
  });

  it('shows nothing of another account', async () => {
    const { db } = context();
    await key(db, ago(500));
    await reading(db, ago(100), ago(100));
    expect(await status(db, b)).toEqual({
      connected: false,
      late: false,
      silent: false,
      ...NONE_UNREAD,
      last_read_at: null,
      last_email_at: null,
    });
  });
});
