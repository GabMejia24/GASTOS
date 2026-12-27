import type { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { fails, insert, publicTables, run, useDb, USER_A, USER_B } from './helpers';

const TABLES = [
  'fin_account_endings',
  'fin_accounts',
  'fin_balances',
  'fin_budgets',
  'fin_categories',
  'fin_rates',
];

/** The only functions a signed-in user may call, all of them security definer. */
const CALLABLE = [
  'fin_archive_account',
  'fin_archive_category',
  'fin_save_account',
  'fin_save_category',
  'fin_set_balance',
  'fin_set_budget',
  'fin_set_rate',
  'fin_start',
];

/** One call of each of them; $1 is a category and $2 an account. */
const CALLS: Record<string, string> = {
  fin_start: 'fin_start()',
  fin_save_category: "fin_save_category($1, 'X', 'casa')",
  fin_archive_category: 'fin_archive_category($1, true)',
  fin_save_account: "fin_save_account($2, 'X', 'Banco Uno', 'credit', '{}', false, null, null, null, null, '')",
  fin_archive_account: 'fin_archive_account($2, true)',
  fin_set_balance: "fin_set_balance($2, 'DOP', 1)",
  fin_set_budget: "fin_set_budget($1, '2027-01-01', 1)",
  fin_set_rate: "fin_set_rate('2027-01-01', 1)",
};

/** Only the parameters the call uses, renumbered from $1. */
function bind(call: string, category: string, account: string): [string, string[]] {
  if (call.includes('$1')) return [`select public.${call}`, [category]];
  if (call.includes('$2')) return [`select public.${call.replace('$2', '$1')}`, [account]];
  return [`select public.${call}`, []];
}

interface Owned {
  category: string;
  account: string;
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
  return { category, account };
}

const context = useDb(async (db) => ({ a: await seedUser(db, USER_A), b: await seedUser(db, USER_B) }));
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

  it('gives authenticated select and nothing else', async () => {
    const { db } = context();
    for (const table of TABLES) {
      expect(await tablePrivileges(db, 'authenticated', table), table).toEqual(['SELECT']);
      for (const privilege of ['INSERT', 'UPDATE', 'REFERENCES']) {
        expect(await hasColumnPrivilege(db, 'authenticated', table, privilege), table).toBe(false);
      }
    }
  });

  it('shows each account its own rows only, and none without a session', async () => {
    const { db } = context();
    for (const table of TABLES) {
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
  it('pins search_path and is closed to anon', async () => {
    expect(
      await functionNames(
        context().db,
        `(not coalesce(proconfig @> array['search_path=""'], false) or has_function_privilege('anon', oid, 'execute'))`,
      ),
    ).toEqual([]);
  });

  it('is security definer only for the listed ones', async () => {
    expect(await functionNames(context().db, 'prosecdef')).toEqual(CALLABLE);
  });

  it('lets authenticated call only those', async () => {
    expect(
      await functionNames(context().db, "has_function_privilege('authenticated', oid, 'execute')"),
    ).toEqual(CALLABLE);
  });

  it('has a call below for each one', () => {
    expect(Object.keys(CALLS).sort()).toEqual(CALLABLE);
  });

  it.each(Object.entries(CALLS))('%s: anon cannot call it, nor anyone without a session', async (name, call) => {
    const { db, data } = context();
    const [sql, params] = bind(call, data.a.category, data.a.account);
    const before = await snapshot(db, USER_A);
    await fails(db, 'anon', sql, params, '42501', `permission denied for function ${name}`);
    await fails(db, 'no_session', sql, params, 'P0001', 'not_found');
    expect(await snapshot(db, USER_A)).toEqual(before);
  });

  // One test connection cannot race itself, so this looks for the lock instead.
  it.each(Object.entries(CALLS))('%s: waits for other changes of the same account', async (_name, call) => {
    const { db, data } = context();
    const locks = async () => (await db.query("select 1 from pg_locks where locktype = 'advisory'")).rows.length;
    expect(await locks()).toBe(0);
    await run(db, a, ...bind(call, data.a.category, data.a.account));
    expect(await locks()).toBe(1);
  });

  it('does not let account B change anything of account A', async () => {
    const { db, data } = context();
    const before = await snapshot(db, USER_A);
    for (const call of Object.values(CALLS)) {
      const [sql, params] = bind(call, data.a.category, data.a.account);
      if (params.length > 0) await fails(db, b, sql, params, 'P0001', 'not_found');
      else await run(db, b, sql, params);
    }
    expect(await snapshot(db, USER_A)).toEqual(before);
  });

  it('fills the account of the caller in what it creates', async () => {
    const { db } = context();
    const before = await snapshot(db, USER_A);
    await run(db, b, "select public.fin_save_category(null, 'Nueva', 'casa')");
    // The bank and ending of A's card are free for B.
    await run(
      db,
      b,
      "select public.fin_save_account(null, 'Otra', 'Banco Dos', 'credit', '{1111}', false, null, null, null, null, '')",
    );
    await run(db, b, "select public.fin_set_rate('2027-02-01', 61)");
    expect(await snapshot(db, USER_A)).toEqual(before);
    for (const table of ['fin_categories', 'fin_accounts', 'fin_rates']) {
      expect((await run(db, b, `select 1 from public.${table}`)).rows.length, table).toBe(2);
    }
  });
});
