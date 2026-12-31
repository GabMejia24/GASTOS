import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, fails, insert, publicTables, run, today, useDb, USER_A, USER_B } from './helpers';

const TABLES = [
  'fin_account_endings',
  'fin_accounts',
  'fin_balances',
  'fin_budgets',
  'fin_categories',
  'fin_emails',
  'fin_ingest_keys',
  'fin_movements',
  'fin_rates',
  'fin_readings',
  'fin_rules',
  'fin_settings',
];

/** The client never reads these: the last two only through fin_mail_status. */
const HIDDEN = ['fin_emails', 'fin_ingest_keys', 'fin_readings'];
const READABLE = TABLES.filter((table) => !HIDDEN.includes(table));

/** The only functions a signed-in user may call, all of them security definer. */
const CALLABLE = [
  'fin_account_balances',
  'fin_archive_account',
  'fin_archive_category',
  'fin_category_movements',
  'fin_create_ingest_key',
  'fin_delete_rule',
  'fin_mail_status',
  'fin_month_comparison',
  'fin_month_summary',
  'fin_month_top',
  'fin_movement_reviews',
  'fin_revoke_ingest_key',
  'fin_save_account',
  'fin_save_category',
  'fin_save_rule',
  'fin_save_settings',
  'fin_set_balance',
  'fin_set_budget',
  'fin_set_movement_category',
  'fin_set_rate',
  'fin_start',
];

/** One call of each function that changes something; $1 is a category, $2 an account, $3 a rule and $4 a movement. */
const WRITES: Record<string, string> = {
  fin_start: 'fin_start()',
  fin_save_category: "fin_save_category($1, 'X', 'casa')",
  fin_archive_category: 'fin_archive_category($1, true)',
  fin_save_account: "fin_save_account($2, 'X', 'Banco Uno', 'credit', '{}', false, null, null, null, null, '')",
  fin_archive_account: 'fin_archive_account($2, true)',
  fin_set_balance: "fin_set_balance($2, 'DOP', 1)",
  fin_set_budget: "fin_set_budget($1, '2027-01-01', 1)",
  fin_set_rate: "fin_set_rate('2027-01-01', 1)",
  fin_save_rule: "fin_save_rule(null, 'Cine', $1)",
  fin_delete_rule: 'fin_delete_rule($3)',
  fin_save_settings: "fin_save_settings(1, 1, 'X', false)",
  fin_create_ingest_key: 'fin_create_ingest_key()',
  fin_revoke_ingest_key: 'fin_revoke_ingest_key()',
  fin_set_movement_category: 'fin_set_movement_category($4, null, false)',
};

/** And of each one that only reads. */
const READS: Record<string, string> = {
  fin_account_balances: 'fin_account_balances()',
  fin_category_movements: "fin_category_movements('2027-01-01', $1)",
  fin_mail_status: 'fin_mail_status()',
  fin_month_comparison: "fin_month_comparison('2027-01-01')",
  fin_month_summary: "fin_month_summary('2027-01-01')",
  fin_month_top: "fin_month_top('2027-01-01', 5)",
  fin_movement_reviews: "fin_movement_reviews('2027-01-01', $1)",
};
const CALLS = { ...WRITES, ...READS };

/** Only the parameters the call uses, renumbered from $1. */
function bind(call: string, owned: Owned): [string, string[]] {
  for (const [i, id] of [owned.category, owned.account, owned.rule, owned.movement].entries()) {
    if (call.includes(`$${i + 1}`)) return [`select public.${call.replace(`$${i + 1}`, '$1')}`, [id]];
  }
  return [`select public.${call}`, []];
}

interface Owned {
  category: string;
  account: string;
  rule: string;
  movement: string;
}

/** A row in every table. */
async function seedUser(db: PGlite, user: string): Promise<Owned> {
  await db.query('insert into auth.users (id) values ($1)', [user]);
  const own = { user_id: user };
  const category = await insert(db, 'fin_categories', { ...own, name: 'Comida', icon: 'cubiertos', position: 1 });
  const account = await insert(db, 'fin_accounts', { ...own, name: 'Tarjeta', bank: 'Banco Uno', kind: 'credit' });
  await insert(db, 'fin_account_endings', { ...own, account_id: account, ending: '1111' });
  await insert(db, 'fin_balances', {
    ...own,
    account_id: account,
    currency: 'DOP',
    amount: 100,
    noted_at: '2027-01-02T12:00:00Z',
  });
  await insert(db, 'fin_budgets', { ...own, category_id: category, month: '2027-01-01', amount: 500 });
  await insert(db, 'fin_rates', { ...own, month: '2027-01-01', usd_rate: 60 });
  const movement = await insert(db, 'fin_movements', {
    ...own,
    occurred_on: '2027-01-03',
    type: 'expense',
    amount: 10,
    currency: 'DOP',
    category_id: category,
    account_id: account,
  });
  const rule = await insert(db, 'fin_rules', { ...own, contains: 'Colmado', category_id: category });
  await insert(db, 'fin_settings', own);
  await insert(db, 'fin_ingest_keys', { ...own, key_hash: user.slice(-1).repeat(64) });
  await insert(db, 'fin_readings', { ...own, last_read_at: '2027-01-15T11:00:00Z' });
  await insert(db, 'fin_emails', {
    ...own,
    email_id: 'correo',
    position: 0,
    bank: 'Banco Uno',
    received_at: '2027-01-03T12:00:00Z',
    movement_id: movement,
    state: 'linked',
  });
  return { category, account, rule, movement };
}

const context = useDb(async (db) => {
  // No test depends on the real date.
  await today(db, '2027-01-15');
  return { a: await seedUser(db, USER_A), b: await seedUser(db, USER_B) };
});
const a = { user: USER_A };
const b = { user: USER_B };

const PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];

async function tablePrivileges(db: PGlite, role: string, table: string): Promise<string[]> {
  const { rows } = await db.query<{ p: string }>(
    'select p from unnest($1::text[]) p where has_table_privilege($2, $3, p)',
    [`{${PRIVILEGES.join(',')}}`, role, `public.${table}`],
  );
  return rows.map((row) => row.p);
}

async function hasColumnPrivilege(db: PGlite, role: string, table: string, privilege: string): Promise<boolean> {
  const { rows } = await db.query<{ v: boolean }>('select has_any_column_privilege($1, $2, $3) as v', [
    role,
    `public.${table}`,
    privilege,
  ]);
  return rows[0]!.v;
}

async function snapshot(db: PGlite, user: string): Promise<string[]> {
  const out: string[] = [];
  for (const table of TABLES) {
    const { rows } = await db.query<{ r: string }>(
      `select to_jsonb(t)::text as r from public.${table} t where user_id = $1 order by 1`,
      [user],
    );
    out.push(...rows.map((row) => `${table} ${row.r}`));
  }
  return out;
}

const functionNames = async (db: PGlite, condition: string) =>
  (
    await db.query<{ proname: string }>(
      `select proname from pg_proc where pronamespace = 'public'::regnamespace and ${condition} order by 1`,
    )
  ).rows.map((row) => row.proname);

describe('what the migrations add', () => {
  it('is all prefixed fin_', async () => {
    const { db } = context();
    const { rows } = await db.query<{ name: string }>(
      `select relname as name from pg_class where relnamespace = 'public'::regnamespace
       union all select proname from pg_proc where pronamespace = 'public'::regnamespace
       union all select typname from pg_type where typnamespace = 'public'::regnamespace`,
    );
    expect(rows.length).toBeGreaterThan(0);
    // Array types are named after their table with a leading underscore.
    expect(rows.filter((row) => !/^_?fin_/.test(row.name))).toEqual([]);
  });
});

describe('every table', () => {
  it('includes the tables of the design', async () => {
    expect(await publicTables(context().db)).toEqual(TABLES);
  });

  it('has RLS enabled', async () => {
    const { rows } = await context().db.query(
      `select relname from pg_class
        where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and not relrowsecurity`,
    );
    expect(rows).toEqual([]);
  });

  it('gives anon nothing', async () => {
    const { db } = context();
    for (const table of TABLES) {
      expect(await tablePrivileges(db, 'anon', table), table).toEqual([]);
      for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) {
        expect(await hasColumnPrivilege(db, 'anon', table, privilege), table).toBe(false);
      }
      await fails(db, 'anon', `select * from public.${table}`, [], '42501', `permission denied for table ${table}`);
    }
  });

  it('gives authenticated select, except on the hidden ones, and nothing else', async () => {
    const { db } = context();
    for (const table of HIDDEN) {
      expect(await tablePrivileges(db, 'authenticated', table), table).toEqual([]);
      for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) {
        expect(await hasColumnPrivilege(db, 'authenticated', table, privilege), table).toBe(false);
      }
      await fails(db, a, `select * from public.${table}`, [], '42501', `permission denied for table ${table}`);
    }
    for (const table of READABLE) {
      expect(await tablePrivileges(db, 'authenticated', table), table).toEqual(['SELECT']);
      for (const privilege of ['INSERT', 'UPDATE', 'REFERENCES']) {
        expect(await hasColumnPrivilege(db, 'authenticated', table, privilege), table).toBe(false);
      }
    }
  });

  it('lets service_role read the tables of the mail', async () => {
    for (const table of ['fin_emails', 'fin_rules', 'fin_settings', 'fin_ingest_keys', 'fin_readings']) {
      expect(await tablePrivileges(context().db, 'service_role', table), table).toEqual(['SELECT']);
    }
  });

  it('shows each account its own rows only, and none without a session', async () => {
    const { db } = context();
    for (const table of READABLE) {
      for (const [actor, id] of [
        [a, USER_A],
        [b, USER_B],
      ] as const) {
        const { rows } = await run<{ user_id: string }>(db, actor, `select user_id from public.${table}`);
        expect(rows, table).toEqual([{ user_id: id }]);
      }
      expect((await run(db, 'no_session', `select * from public.${table}`)).rows, table).toEqual([]);
    }
  });

  it('rejects rows written in another name even if a grant slipped through', async () => {
    const { db } = context();
    for (const table of TABLES) {
      await db.exec(`grant insert on public.${table} to authenticated`);
      await fails(
        db,
        b,
        `insert into public.${table} (user_id) values ($1)`,
        [USER_A],
        '42501',
        'violates row-level security policy',
      );
    }
  });

  it('empties when the account is deleted', async () => {
    const { db } = context();
    const others = await snapshot(db, USER_B);
    await run(db, 'auth_admin', 'delete from auth.users where id = $1', [USER_A]);
    expect(await snapshot(db, USER_A)).toEqual([]);
    expect(await snapshot(db, USER_B)).toEqual(others);
  });
});

describe('every function', () => {
  // A database of its own: the pinned clock of the others replaces fin_now and would hide its settings.
  let untouched: PGlite;
  beforeAll(async () => {
    untouched = await createDb();
  }, 60_000);
  afterAll(async () => {
    await untouched.close();
  });

  it('pins search_path and is closed to anon', async () => {
    expect(
      await functionNames(
        untouched,
        `(not coalesce(proconfig @> array['search_path=""'], false) or has_function_privilege('anon', oid, 'execute'))`,
      ),
    ).toEqual([]);
  });

  it('is security definer only for the listed ones', async () => {
    expect(await functionNames(untouched, 'prosecdef')).toEqual([...CALLABLE, 'fin_ingest'].sort());
  });

  it('gives the mail entry to the server only', async () => {
    expect(
      await functionNames(
        untouched,
        `proname like 'fin\\_ingest%' and has_function_privilege('service_role', oid, 'execute')`,
      ),
    ).toEqual(['fin_ingest']);
    // The comparison of bank names runs only inside the entry.
    expect(
      await functionNames(
        untouched,
        `proname = 'fin_ingest_same_bank' and not has_function_privilege('authenticated', oid, 'execute')
         and not has_function_privilege('anon', oid, 'execute')`,
      ),
    ).toEqual(['fin_ingest_same_bank']);
    expect(
      await functionNames(untouched, `proname in ('fin_movement_reviews', 'fin_set_movement_category')
        and has_function_privilege('service_role', oid, 'execute')`),
    ).toEqual([]);
  });

  it('lets service_role call only the server helpers among those of the mail', async () => {
    const added = [
      'fin_create_ingest_key',
      'fin_delete_rule',
      'fin_lock_user',
      'fin_mail_status',
      'fin_normalize',
      'fin_revoke_ingest_key',
      'fin_rule_for',
      'fin_save_rule',
      'fin_save_settings',
      'fin_settings_for',
    ];
    expect(await functionNames(untouched, `proname = any ('{${added.join(',')}}')`)).toEqual(added);
    expect(
      await functionNames(
        untouched,
        `proname = any ('{${added.join(',')}}') and has_function_privilege('service_role', oid, 'execute')`,
      ),
    ).toEqual(['fin_lock_user', 'fin_normalize', 'fin_rule_for', 'fin_settings_for']);
  });

  it('lets authenticated call only those', async () => {
    expect(
      await functionNames(untouched, "has_function_privilege('authenticated', oid, 'execute')"),
    ).toEqual(CALLABLE);
  });

  it('has a call below for each one', () => {
    expect(Object.keys(CALLS).sort()).toEqual(CALLABLE);
  });

  it.each(Object.entries(CALLS))('%s: anon cannot call it, nor anyone without a session', async (name, call) => {
    const { db, data } = context();
    const [sql, params] = bind(call, data.a);
    const before = await snapshot(db, USER_A);
    await fails(db, 'anon', sql, params, '42501', `permission denied for function ${name}`);
    await fails(db, 'no_session', sql, params, 'P0001', 'not_found');
    expect(await snapshot(db, USER_A)).toEqual(before);
  });

  // One test connection cannot race itself, so this looks for the lock instead.
  it.each(Object.entries(WRITES))('%s: waits for other changes of the same account only', async (_name, call) => {
    const { db, data } = context();
    const locks = async () => (await db.query("select 1 from pg_locks where locktype = 'advisory'")).rows.length;
    expect(await locks()).toBe(0);
    await run(db, a, ...bind(call, data.a));
    expect(await locks()).toBe(1);
    // B takes a lock of its own, with another key.
    await run(db, b, ...bind(call, data.b));
    expect(await locks()).toBe(2);
  });

  it('does not let account B change anything of account A', async () => {
    const { db, data } = context();
    const before = await snapshot(db, USER_A);
    for (const call of Object.values(CALLS)) {
      const [sql, params] = bind(call, data.a);
      if (params.length > 0) await fails(db, b, sql, params, 'P0001', 'not_found');
      else await run(db, b, sql, params);
    }
    expect(await snapshot(db, USER_A)).toEqual(before);
  });

  it('fills the account of the caller in what it creates', async () => {
    const { db } = context();
    const before = await snapshot(db, USER_A);
    await run(db, b, "select public.fin_save_category(null, 'Nueva', 'casa')");
    await run(
      db,
      b,
      "select public.fin_save_account(null, 'Otra', 'Banco Dos', 'credit', '{2222}', false, null, null, null, null, '')",
    );
    await run(db, b, "select public.fin_set_rate('2027-02-01', 61)");
    expect(await snapshot(db, USER_A)).toEqual(before);
    for (const table of ['fin_categories', 'fin_accounts', 'fin_rates']) {
      expect((await run(db, b, `select 1 from public.${table}`)).rows.length, table).toBe(2);
    }
  });
});

/** Each test gives the two accounts different data, so a missing filter by user shows. */
describe('what one account has never counts for the other', () => {
  const rateRows = async (db: PGlite, user: string) =>
    (
      await db.query(
        'select month::text, usd_rate::float8 as rate from public.fin_rates where user_id = $1 order by month',
        [user],
      )
    ).rows;

  const rateFor = async (db: PGlite, user: string, month: string) =>
    (await db.query<{ v: number | null }>('select public.fin_rate_for($1, $2)::float8 as v', [user, month])).rows[0]!.v;

  const setRates = async (db: PGlite, rows: [user: string, month: string, rate: number][]) => {
    await db.exec('delete from public.fin_rates');
    for (const [user_id, month, usd_rate] of rows) await insert(db, 'fin_rates', { user_id, month, usd_rate });
  };

  it('lets B use the bank and ending of a card of A', async () => {
    const { db } = context();
    await db.query('delete from public.fin_movements where user_id = $1', [USER_B]);
    await db.query('delete from public.fin_accounts where user_id = $1', [USER_B]);
    await run(
      db,
      b,
      "select public.fin_save_account(null, 'Otra', 'Banco Uno', 'credit', '{1111}', false, null, null, null, null, '')",
    );
    expect((await run(db, b, 'select ending from public.fin_account_endings')).rows).toEqual([{ ending: '1111' }]);
  });

  it('gives B no rate while only A has one', async () => {
    const { db } = context();
    await setRates(db, [[USER_A, '2027-01-01', 70]]);
    // The month of the row or later, and one before it.
    expect(await rateFor(db, USER_B, '2027-03-01')).toBeNull();
    expect(await rateFor(db, USER_B, '2026-06-01')).toBeNull();
  });

  it('gives B its own rate, both after and before its first month', async () => {
    const { db } = context();
    await setRates(db, [
      [USER_A, '2026-11-01', 70],
      [USER_A, '2027-02-01', 71],
      [USER_B, '2027-01-01', 50],
    ]);
    expect(await rateFor(db, USER_B, '2027-03-01')).toBe(50);
    expect(await rateFor(db, USER_B, '2026-12-01')).toBe(50);
  });

  it('never stores a rate of A when B changes a past month', async () => {
    const { db } = context();
    await today(db, '2027-03-15');
    await setRates(db, [[USER_A, '2027-01-01', 70]]);
    await run(db, b, "select public.fin_set_rate('2027-01-01', 50)");
    expect(await rateRows(db, USER_B)).toEqual([{ month: '2027-01-01', rate: 50 }]);
  });

  it('starts B with its nine categories while only A has some', async () => {
    const { db } = context();
    await db.query('delete from public.fin_movements where user_id = $1', [USER_B]);
    await db.query('delete from public.fin_categories where user_id = $1', [USER_B]);
    await run(db, b, 'select public.fin_start()');
    expect((await run(db, b, 'select id from public.fin_categories')).rows).toHaveLength(9);
  });

  it('places a new category of B after the ones of B', async () => {
    const { db } = context();
    await insert(db, 'fin_categories', { user_id: USER_A, name: 'Hogar', icon: 'casa', position: 7 });
    await run(db, b, "select public.fin_save_category(null, 'Nueva', 'casa')");
    expect((await run(db, b, "select position from public.fin_categories where name = 'Nueva'")).rows).toEqual([
      { position: 2 },
    ]);
  });
});
