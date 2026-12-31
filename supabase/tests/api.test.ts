// The app's own calls against the real SQL: a wrong parameter or key name shows here.
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createFinanceApi, DEFAULT_MAIL_SETTINGS, type FinanceApi } from '../../src/finance/api.ts';
import type { AccountInput, Category } from '../../src/finance/types.ts';
import { DEV_KEY, DEV_USER, startServer } from './devServer.ts';
import { SEED_NOW } from './seed.ts';

let server: Awaited<ReturnType<typeof startServer>>;
let api: FinanceApi;

beforeAll(async () => {
  server = await startServer({ port: 0, fakeNow: SEED_NOW, seed: true });
  const client = createClient(server.url, DEV_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await client.auth.signInWithPassword({ email: DEV_USER.email, password: DEV_USER.password });
  expect(error).toBeNull();
  api = createFinanceApi(client);
}, 60_000);
afterAll(async () => {
  await server.close();
});

const MONTH = '2027-01-01';
const named = <T extends { name: string }>(list: T[], name: string) => list.find((item) => item.name === name)!;

it('reads what the seed wrote', async () => {
  await api.start();
  const categories = await api.categories();
  expect(categories).toHaveLength(9);
  expect(categories[0]).toEqual({ id: expect.any(String), name: 'Comida', icon: 'cubiertos', role: null, archived: false });
  expect(categories.at(-1)).toMatchObject({ name: 'Deudas', role: 'debts' });

  const accounts = await api.accounts();
  expect(accounts.map((a) => a.name)).toEqual(['Cuenta Uno', 'Efectivo', 'Tarjeta Dos', 'Tarjeta Uno']);
  expect(named(accounts, 'Tarjeta Uno')).toEqual({
    id: expect.any(String),
    name: 'Tarjeta Uno',
    bank: 'Banco Uno',
    kind: 'credit',
    endings: ['0042'],
    hasUsdLine: true,
    limitDop: 50000,
    limitUsd: 1000,
    closingDay: 15,
    paymentDay: 5,
    note: '',
    archived: false,
  });

  const balances = await api.balances();
  expect(balances).toHaveLength(5);
  expect(balances[0]).toEqual({
    accountId: expect.any(String),
    currency: expect.stringMatching(/^(DOP|USD)$/),
    balance: expect.any(Number),
    notedAt: expect.stringMatching(/^2027-01-05T/),
    missingRate: false,
  });

  const first = (await api.firstRateMonth())!;
  expect(first).toMatch(/^202\d-\d\d-01$/);
  expect(await api.nextRateMonth('2000-01-01')).toBe(first);
  expect(await api.nextRateMonth('2099-01-01')).toBeNull();

  const summary = await api.summary(MONTH);
  expect(summary).toEqual({
    month: MONTH,
    usdRate: 60,
    budget: 40000,
    spent: expect.any(Number),
    left: expect.any(Number),
    income: 50000,
    held: 1,
    missingRate: false,
    categories: expect.any(Array),
  });
  expect(summary.categories[0]).toEqual({
    id: categories[0]!.id,
    name: 'Comida',
    icon: 'cubiertos',
    archived: false,
    budget: 10000,
    spent: expect.any(Number),
  });
});

it('reads the movements of a category, the comparison and the top', async () => {
  const summary = await api.summary(MONTH);
  const food = named(await api.categories(), 'Comida');
  const movements = await api.categoryMovements(MONTH, food.id);
  expect(movements[0]).toEqual({
    id: expect.any(String),
    occurredOn: '2027-01-19',
    occurredAt: expect.any(String),
    type: 'expense',
    merchant: expect.any(String),
    amount: expect.any(Number),
    currency: 'DOP',
    usdRate: null,
    pesos: expect.any(Number),
    ownPercent: 100,
    ownPesos: expect.any(Number),
    accountId: expect.any(String),
    held: false,
    source: 'manual',
    estimated: false,
    note: expect.any(String),
  });
  expect(movements.reduce((sum, m) => sum + m.ownPesos!, 0)).toBe(summary.categories[0]!.spent);
  expect((await api.categoryMovements(MONTH, null)).length).toBeGreaterThan(0);
  await expect(api.categoryMovements(MONTH, '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({
    message: 'not_found',
  });

  const comparison = await api.comparison(MONTH);
  expect(comparison).toEqual({
    month: MONTH,
    previous: '2026-12-01',
    throughDay: 20,
    currentTotal: summary.spent,
    previousTotal: expect.any(Number),
    previousFullTotal: 16000,
    missingRate: false,
    categories: expect.any(Array),
  });
  expect(comparison.categories[0]).toEqual({
    id: food.id,
    name: 'Comida',
    icon: 'cubiertos',
    archived: false,
    current: summary.categories[0]!.spent,
    previous: 8000,
  });

  const top = await api.top(MONTH, 3);
  expect(top).toEqual({
    totalPositive: summary.spent,
    refunds: 0,
    others: expect.any(Number),
    othersCount: expect.any(Number),
    top: expect.any(Array),
  });
  expect(top.top).toHaveLength(3);
  expect(top.top[0]).toEqual({ id: food.id, name: 'Comida', icon: 'cubiertos', spent: 6000 });
});

it('saves and archives a category', async () => {
  await api.saveCategory({ id: null, name: 'Mascotas', icon: 'corazon' });
  const { id } = named(await api.categories(), 'Mascotas');
  await api.saveCategory({ id, name: 'Animales', icon: 'hoja' });
  expect(named(await api.categories(), 'Animales')).toMatchObject({ id, icon: 'hoja' });

  await expect(api.saveCategory({ id: null, name: 'animales', icon: 'casa' })).rejects.toMatchObject({
    code: '23505',
    message: expect.stringContaining('fin_categories'),
  });

  await api.archiveCategory(id, true);
  expect(named(await api.categories(), 'Animales').archived).toBe(true);
  await api.archiveCategory(id, false);
  expect(named(await api.categories(), 'Animales').archived).toBe(false);
});

it('saves and archives an account, and writes its balance', async () => {
  const input: AccountInput = {
    id: null,
    name: 'Tarjeta Tres',
    bank: 'Banco Tres',
    kind: 'credit',
    endings: ['0007', '0100'],
    hasUsdLine: true,
    limitDop: '999999999999.99',
    limitUsd: '250.50',
    closingDay: 31,
    paymentDay: null,
    note: 'Con "comillas", y coma',
  };
  await api.saveAccount(input);
  const saved = named(await api.accounts(), 'Tarjeta Tres');
  expect(saved).toEqual({ ...input, id: saved.id, limitDop: 999999999999.99, limitUsd: 250.5, archived: false });

  await api.saveAccount({ ...input, id: saved.id, endings: [], limitDop: null, limitUsd: null, closingDay: null });
  expect(named(await api.accounts(), 'Tarjeta Tres')).toMatchObject({
    id: saved.id,
    endings: [],
    limitDop: null,
    limitUsd: null,
    closingDay: null,
  });

  await api.setBalance(saved.id, 'DOP', '-40.50');
  await api.setBalance(saved.id, 'USD', '12.00');
  const own = (await api.balances()).filter((b) => b.accountId === saved.id);
  expect(own.map((b) => [b.currency, b.balance])).toEqual([
    ['DOP', -40.5],
    ['USD', 12],
  ]);

  await api.archiveAccount(saved.id, true);
  expect(named(await api.accounts(), 'Tarjeta Tres').archived).toBe(true);
  await api.archiveAccount(saved.id, false);
  expect(named(await api.accounts(), 'Tarjeta Tres').archived).toBe(false);

  await expect(api.saveAccount({ ...input, id: null, bank: 'Banco Uno', endings: ['0042'] })).rejects.toEqual({
    code: 'P0001',
    message: 'ending_taken',
  });
});

it('keeps the key, the settings and the rules of the mail', async () => {
  expect(await api.mailStatus()).toEqual({
    connected: false,
    lastReadAt: null,
    lastEmailAt: null,
    late: false,
    silent: false,
    unreadTotal: 0,
    unreadRecent: false,
    unread: [],
  });
  expect(await api.mailSettings()).toEqual(DEFAULT_MAIL_SETTINGS);

  expect(await api.createIngestKey()).toMatch(/^[0-9a-f]{64}$/);
  expect(await api.mailStatus()).toMatchObject({ connected: true, lastReadAt: null });
  await api.revokeIngestKey();
  expect((await api.mailStatus()).connected).toBe(false);

  await api.saveSettings({
    payrollAmount: '45000.00',
    highAmount: '7500.50',
    holderName: 'Persona Inventada',
    summaryEmail: false,
  });
  expect(await api.mailSettings()).toEqual({
    payrollAmount: 45000,
    highAmount: 7500.5,
    holderName: 'Persona Inventada',
    summaryEmail: false,
  });
  await api.saveSettings({ payrollAmount: null, highAmount: '10000.00', holderName: '', summaryEmail: true });
  expect(await api.mailSettings()).toEqual(DEFAULT_MAIL_SETTINGS);

  const food = named(await api.categories(), 'Comida');
  await api.saveRule({ id: null, contains: 'Comercio Inventado', categoryId: food.id });
  const [rule] = await api.rules();
  expect(rule).toEqual({ id: expect.any(String), contains: 'Comercio Inventado', categoryId: food.id });
  // What the messages of the app recognise.
  await expect(api.saveRule({ id: null, contains: 'COMERCIO INVENTADO', categoryId: food.id })).rejects.toMatchObject({
    code: '23505',
    message: expect.stringContaining('fin_rules'),
  });
  await expect(api.saveRule({ id: null, contains: 'á', categoryId: food.id })).rejects.toMatchObject({
    code: '23514',
    message: expect.stringContaining('fin_rules'),
  });
  await api.deleteRule(rule!.id);
  expect(await api.rules()).toEqual([]);
});

it('sets a budget and the dollar rate', async () => {
  const { id } = named(await api.categories(), 'Hogar');
  await api.setBudget(id, MONTH, '1234.50');
  await api.setRate(MONTH, '61.2575');
  const summary = await api.summary(MONTH);
  expect(summary.usdRate).toBe(61.2575);
  expect(summary.categories.find((c) => c.id === id)!.budget).toBe(1234.5);
});

it('changes the category of an expense, makes it the rule of its merchant and reads why to look at it', async () => {
  const [food, other] = (await api.categories()) as [Category, Category];
  const [movement] = await api.categoryMovements(MONTH, food.id);
  // What the seed wrote by hand has nothing to look at.
  expect(await api.movementReviews(MONTH, food.id)).toEqual([]);
  await api.setMovementCategory(movement!.id, other.id, true);
  expect((await api.categoryMovements(MONTH, other.id)).map((m) => m.id)).toContain(movement!.id);
  expect(await api.rules()).toContainEqual({ id: expect.any(String), contains: movement!.merchant, categoryId: other.id });
  expect(await api.movementReviews(MONTH, null)).toEqual(expect.any(Array));
});
