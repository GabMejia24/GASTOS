import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { DEV_KEY, DEV_USER, startServer } from './devServer.ts';
import { SEED_NOW } from './seed.ts';

let server: Awaited<ReturnType<typeof startServer>>;

beforeAll(async () => {
  server = await startServer({ port: 0, fakeNow: '2027-03-10T12:00:00-04:00' });
}, 60_000);
afterAll(async () => {
  await server.close();
});

const connect = (url: string) => createClient(url, DEV_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

it('serves the app flows to the real Supabase client', async () => {
  const client = connect(server.url);

  const anonymous = await client.from('fin_categories').select('id');
  expect(anonymous.error?.code).toBe('42501');
  expect((await client.rpc('fin_start')).error?.code).toBe('42501');
  const wrong = await client.auth.signInWithPassword({ email: DEV_USER.email, password: 'no' });
  expect(wrong.error?.code).toBe('invalid_credentials');

  const signedIn = await client.auth.signInWithPassword({ email: DEV_USER.email, password: DEV_USER.password });
  expect(signedIn.error).toBeNull();
  expect((await client.auth.getUser()).data.user?.id).toBe(DEV_USER.id);
  expect((await client.auth.refreshSession()).error).toBeNull();

  expect(await client.rpc('fin_start')).toMatchObject({ error: null, status: 204 });
  const categories = await client.from('fin_categories').select('name').is('archived_at', null).order('position');
  expect(categories.data).toHaveLength(9);

  const account = {
    p_id: null,
    p_name: 'Tarjeta',
    p_bank: 'Banco Uno',
    p_kind: 'credit',
    p_endings: ['0042', '1111'],
    p_has_usd_line: false,
    p_limit_dop: '1000.00',
    p_limit_usd: null,
    p_closing_day: 15,
    p_payment_day: null,
    p_note: 'Con "comillas", y coma',
  };
  const saved = await client.rpc('fin_save_account', account);
  expect(saved.error).toBeNull();
  const endings = await client.from('fin_account_endings').select('ending').eq('account_id', saved.data).order('ending');
  expect(endings.data).toEqual([{ ending: '0042' }, { ending: '1111' }]);
  const taken = await client.rpc('fin_save_account', account);
  expect(taken.error).toMatchObject({ code: 'P0001', message: 'ending_taken' });

  // The clock of the functions is the simulated one.
  await client.rpc('fin_set_balance', { p_account: saved.data, p_currency: 'DOP', p_amount: '10.50' });
  const balance = await client.from('fin_balances').select('amount, noted_at').single();
  expect(balance.data).toMatchObject({ amount: 10.5, noted_at: expect.stringMatching(/^2027-03-10T/) });

  // Grants are the real ones: tables are read only and the helpers are not callable.
  const direct = await client.from('fin_categories').insert({ name: 'Otra', icon: 'casa', position: 10 });
  expect(direct).toMatchObject({ status: 403, error: { code: '42501' } });
  expect((await client.rpc('fin_lock')).error?.code).toBe('42501');

  expect((await client.auth.signOut({ scope: 'local' })).error).toBeNull();
  expect((await client.from('fin_categories').select('id')).error?.code).toBe('42501');
}, 60_000);

it('answers the summary of the demo month', async () => {
  const seeded = await startServer({ port: 0, fakeNow: SEED_NOW, seed: true });
  try {
    const client = connect(seeded.url);
    await client.auth.signInWithPassword({ email: DEV_USER.email, password: DEV_USER.password });
    const summary = async (month: string) => {
      const { data, error } = await client.rpc('fin_month_summary', { p_month: month });
      expect(error).toBeNull();
      return data as {
        spent: number;
        income: number;
        held: number;
        missing_rate: boolean;
        usd_rate: number;
        categories: { id: string | null; budget: number; spent: number }[];
      };
    };

    const january = await summary('2027-01-01');
    // The nine categories, and what has none apart.
    expect(january.categories.filter((c) => c.id !== null)).toHaveLength(9);
    expect(january.categories.filter((c) => c.id === null)).toHaveLength(1);
    expect(january).toMatchObject({ spent: 24200, left: 15800, income: 50000 });
    expect(january.categories.some((c) => c.id !== null && c.spent > c.budget)).toBe(true);
    expect(january).toMatchObject({ held: 1, missing_rate: false, usd_rate: 60 });
    expect((await summary('2026-12-01')).spent).toBeGreaterThan(0);

    const kinds = await client.from('fin_movements').select('type, currency, own_percent').order('occurred_on');
    const movements = kinds.data as { type: string; currency: string; own_percent: number }[];
    expect(new Set(movements.map((m) => m.type))).toEqual(
      new Set(['expense', 'refund', 'income', 'debt_payment', 'savings', 'own']),
    );
    expect(movements.some((m) => m.currency === 'USD')).toBe(true);
    expect(movements.some((m) => m.own_percent < 100)).toBe(true);

    // Enough detail to try the category screen.
    const food = (await client.from('fin_categories').select('id').eq('name', 'Comida').single()).data!.id as string;
    const listed = await client.rpc('fin_category_movements', { p_month: '2027-01-01', p_category: food });
    const days = (listed.data as { occurred_on: string }[]).map((m) => m.occurred_on);
    expect(days.length).toBeGreaterThanOrEqual(4);
    expect(new Set(days).size).toBeGreaterThanOrEqual(4);
    expect(new Set(days).size).toBeLessThan(days.length);

    const detail = await client.from('fin_movements').select('currency, usd_rate, occurred_at, merchant, account_id, note');
    const detailed = detail.data as {
      currency: string;
      usd_rate: number | null;
      occurred_at: string | null;
      merchant: string;
      account_id: string | null;
      note: string;
    }[];
    expect(detailed.some((m) => m.currency === 'USD' && m.usd_rate !== null)).toBe(true);
    expect(detailed.some((m) => m.currency === 'USD' && m.usd_rate === null)).toBe(true);
    expect(detailed.filter((m) => m.occurred_at === null).length).toBeGreaterThan(0);
    expect(detailed.filter((m) => m.occurred_at !== null).length).toBeGreaterThan(detailed.length / 2);
    expect(detailed.every((m) => m.merchant && m.account_id)).toBe(true);
    expect(detailed.filter((m) => m.note).length).toBeGreaterThan(1);
    expect((await summary('2026-12-01')).spent).toBe(16000);

    // Every account has a balance, moved by what came after it was written.
    const written = (await client.from('fin_balances').select('account_id, currency, amount')).data as {
      account_id: string;
      currency: string;
      amount: number;
    }[];
    const current = (await client.rpc('fin_account_balances')).data as {
      account_id: string;
      currency: string;
      balance: number;
    }[];
    expect(current).toHaveLength(5);
    for (const { account_id, currency, amount } of written) {
      const now = current.find((b) => b.account_id === account_id && b.currency === currency);
      expect(now?.balance).not.toBe(amount);
    }

    // The seed gives the clock back.
    const [first] = current;
    await client.rpc('fin_set_balance', { p_account: first!.account_id, p_currency: first!.currency, p_amount: '1' });
    const latest = await client.from('fin_balances').select('noted_at').order('noted_at', { ascending: false });
    expect((latest.data as { noted_at: string }[])[0]!.noted_at).toMatch(/^2027-01-20T/);
  } finally {
    await seeded.close();
  }
}, 60_000);
