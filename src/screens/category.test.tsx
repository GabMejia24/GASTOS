import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { errorMessage } from '@/finance/messages';
import { createFakeAuth, session, sessionFor } from '@/test/fakeAuth';
import { createFakeDb, type Row, type Seed } from '@/test/fakeDb';

const config = { ok: true, url: 'https://example.supabase.co', key: 'test-key' } as const;
const JANUARY = '2027-01-01';
const DECEMBER = '2026-12-01';

const CATEGORIES = [
  { id: 'food', name: 'Comida', icon: 'cubiertos' },
  { id: 'ride', name: 'Transporte', icon: 'maletin' },
  { id: 'old', name: 'Antigua', icon: 'caja', archived_at: '2027-01-02T00:00:00Z' },
];
const ACCOUNTS = [
  { id: 'visa', name: 'Visa de prueba', bank: 'Banco Ejemplo', kind: 'credit' },
  { id: 'closed', name: 'Cuenta vieja', archived_at: '2027-01-02T00:00:00Z' },
];
const ENDINGS = [
  { account_id: 'visa', ending: '1111' },
  { account_id: 'visa', ending: '2222' },
];

const row = (id: string, extra: Row = {}): Row => ({
  id,
  type: 'expense',
  amount: 100,
  occurred_on: '2027-01-18',
  category_id: 'food',
  merchant: id,
  account_id: 'visa',
  ...extra,
});

const seed = (more: Seed = {}): Seed => ({
  categories: CATEGORIES,
  accounts: ACCOUNTS,
  endings: ENDINGS,
  rates: { [JANUARY]: 60 },
  budgets: { [`${JANUARY}|food`]: 1000 },
  spent: { [`${JANUARY}|food`]: 550, [`${JANUARY}|old`]: 20 },
  movements: [
    row('Colmado Uno', { occurred_at: '2027-01-18T19:45:00+00:00' }),
    row('Cafetería Dos', { amount: 50, occurred_on: '2027-01-17', account_id: null }),
    row('Mercado Tres', { amount: 400, occurred_on: '2027-01-17' }),
  ],
  ...more,
});

async function setup(more?: Seed, { path = '/categoria/food', strict = false, prepare = (_: Db) => {} } = {}) {
  window.history.replaceState(null, '', path);
  const db = createFakeDb(seed(more));
  prepare(db);
  const auth = createFakeAuth(session, db);
  const app = <App config={config} client={auth.client} />;
  render(strict ? <StrictMode>{app}</StrictMode> : app);
  await screen.findByRole('navigation');
  return { db, auth, user: userEvent.setup() };
}
type Db = ReturnType<typeof createFakeDb>;

const main = () => within(screen.getByRole('main'));
const heading = () => screen.getByRole('heading', { level: 1 });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const movement = (merchant: string) => main().findByRole('button', { name: new RegExp(merchant) });
const month = () => screen.getAllByRole('heading', { level: 2 })[0]!;
const days = () => screen.getAllByRole('heading', { level: 2 }).slice(1).map((h) => h.textContent);
const inicio = () => within(screen.getByRole('navigation')).getByRole('link', { name: 'Inicio' });
const reads = (db: Db) => db.calls.filter((c) => c.name === 'fin_category_movements');
/** The value beside a term of the sheet. */
const detail = (term: string) => within(screen.getByRole('dialog')).getByText(term, { selector: 'dt' }).nextElementSibling;
const online = () => act(async () => void window.dispatchEvent(new Event('online')));

/** The app is seen again, long enough after the last read for that to read anew. */
function seenAgain() {
  vi.setSystemTime(Date.now() + 30_000);
  return document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-20T12:00:00-04:00'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the screen of a category', () => {
  it('shows the total of the summary, not one added up from the list', async () => {
    await setup();
    await movement('Colmado Uno');
    expect(heading()).toHaveTextContent('Comida');
    expect(document.title).toContain('Comida');
    expect(screen.getByText('Llevas gastado').parentElement).toHaveTextContent('RD$ 550.00');
    expect(screen.getByText('de RD$ 1,000.00')).toBeInTheDocument();
    const bar = document.querySelector('.bar')!;
    expect(bar).toHaveAttribute('aria-hidden', 'true');
    expect(bar.querySelector<HTMLElement>('span')!.style.width).toBe('55%');
  });

  /** What the rows that count show, added up in cents, and what the heading says. */
  async function added() {
    await movement('Colmado Uno');
    const cents = (text: string) => Math.round(Number(text.replace(/[^0-9.−]/g, '').replace('−', '-')) * 100);
    const counted = [...document.querySelectorAll('.movement')].filter((m) => !m.querySelector('.uncounted'));
    return {
      rows: counted.reduce((sum, m) => sum + cents(m.querySelector('.sum > span')!.textContent!), 0),
      heading: cents(screen.getByText('Llevas gastado').parentElement!.querySelector('strong')!.textContent!),
    };
  }

  it('lists movements that add up to the total of the heading', async () => {
    await setup();
    const { rows, heading } = await added();
    expect(heading).toBe(55000);
    expect(rows).toBe(heading);
  });

  it('adds up without those held or without a rate, which are listed too', async () => {
    await setup({
      rates: {},
      movements: [
        row('Colmado Uno', { amount: 600 }),
        row('Vuelta', { amount: 50, type: 'refund' }),
        row('Retenida', { amount: 70, status: 'held' }),
        row('Sin tasa', { amount: 3, currency: 'USD' }),
      ],
    });
    const { rows, heading } = await added();
    expect(rows).toBe(heading);
    expect(document.querySelectorAll('.movement')).toHaveLength(4);
  });

  it('says it is updating while a new total has the old list under it', async () => {
    const { db } = await setup();
    await movement('Colmado Uno');
    const held = db.hold('fin_category_movements');
    await act(async () => void seenAgain());
    const saying = await screen.findByText('Actualizando…');
    expect(saying.closest('[aria-live]')).toHaveAttribute('aria-live', 'polite');
    await act(async () => held.stop());
    expect(screen.queryByText('Actualizando…')).not.toBeInTheDocument();
  });

  it('says by how much the budget was exceeded', async () => {
    await setup({ spent: { [`${JANUARY}|food`]: 1040 } });
    expect(screen.getByText('Te pasaste por RD$ 40.00')).toBeInTheDocument();
  });

  it('keeps Inicio marked in the menu and links back to it', async () => {
    const { user } = await setup();
    expect(inicio()).toHaveAttribute('aria-current', 'true');
    await user.click(main().getByRole('link', { name: 'Inicio' }));
    expect(window.location.pathname).toBe('/');
    expect(inicio()).toHaveAttribute('aria-current', 'page');
  });

  it('groups the list by day, newest first, with account and time', async () => {
    await setup();
    const first = await movement('Colmado Uno');
    expect(days()).toEqual(['Lunes 18 de enero', 'Domingo 17 de enero']);
    expect(first).toHaveTextContent('Visa de prueba · 3:45 p. m.');
    expect(first).toHaveTextContent('RD$ 100.00');
    const second = await movement('Cafetería Dos');
    expect(second).toHaveTextContent('Sin cuenta');
    expect(second).not.toHaveTextContent(/[ap]\. m\./);
  });

  it('names what has no merchant or account', async () => {
    await setup({
      movements: [row('a', { merchant: '', account_id: 'deleted' }), row('Tres', { account_id: 'closed' })],
    });
    expect(await movement('Sin nombre')).toHaveTextContent('Cuenta desconocida');
    expect(await movement('Tres')).toHaveTextContent('Cuenta vieja');
  });

  it('shows the own share in pesos, the dollars below, and refunds with their word', async () => {
    await setup({
      movements: [
        row('Compartida', { amount: 400, own_percent: 25 }),
        row('Fuera', { amount: 2, currency: 'USD' }),
        row('Vuelta', { amount: 40, type: 'refund' }),
      ],
    });
    const shared = await movement('Compartida');
    expect(shared).toHaveTextContent('RD$ 100.00');
    expect(shared).toHaveTextContent('Tu parte: 25 %');
    expect(shared).not.toHaveTextContent('400.00');
    const abroad = await movement('Fuera');
    expect(abroad).toHaveTextContent('RD$ 120.00');
    expect(abroad).toHaveTextContent('US$ 2.00');
    const back = await movement('Vuelta');
    expect(back).toHaveTextContent('−RD$ 40.00');
    expect(back).toHaveTextContent('Devolución');
    expect(screen.queryByText(/Sin contar/)).not.toBeInTheDocument();
  });

  it('keeps in their day those that do not count, with the reason', async () => {
    await setup({
      rates: {},
      movements: [row('Retenida', { status: 'held' }), row('Sin tasa', { amount: 3, currency: 'USD' })],
    });
    expect(await movement('Retenida')).toHaveTextContent('Sin contar: retenido');
    const unrated = await movement('Sin tasa');
    expect(unrated).toHaveTextContent('US$ 3.00');
    expect(unrated).toHaveTextContent('Sin contar: falta la tasa del dólar');
    expect(unrated).not.toHaveTextContent('RD$');
    expect(days()).toEqual(['Lunes 18 de enero']);
  });

  it('says when nothing was spent, also in a category out of the summary', async () => {
    await setup({ movements: [], spent: {} }, { path: '/categoria/old' });
    expect(await screen.findByText('Este mes no hay gastos en Antigua.')).toBeInTheDocument();
    expect(screen.getByText('archivada')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cambiar presupuesto' })).not.toBeInTheDocument();
  });

  it('gathers what has no category, without a budget', async () => {
    const { db } = await setup(
      { movements: [row('Suelto', { category_id: null })], spent: { [`${JANUARY}|null`]: 100 } },
      { path: '/categoria/sin-categoria' },
    );
    await movement('Suelto');
    expect(heading()).toHaveTextContent('Sin categoría');
    expect(reads(db)[0]!.args).toEqual({ p_month: JANUARY, p_category: null });
    expect(screen.queryByRole('button', { name: 'Cambiar presupuesto' })).not.toBeInTheDocument();
    expect(screen.queryByText(/presupuesto/)).not.toBeInTheDocument();
  });

  it.each(['/categoria/nope', '/categoria/%22%5D'])('goes to Inicio from %s, replacing the entry', async (path) => {
    const entries = window.history.length;
    const { db } = await setup(undefined, { path });
    // The address changes a moment before the screen does.
    expect(await screen.findByRole('heading', { level: 1, name: 'Inicio' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
    expect(window.history.length).toBe(entries);
    expect(reads(db)).toHaveLength(0);
  });

  it('opens the budget sheet and gives the focus back to its button', async () => {
    const { db, user } = await setup();
    await movement('Colmado Uno');
    await user.click(button('Cambiar presupuesto'));
    const field = screen.getByLabelText('Presupuesto');
    await user.clear(field);
    await user.type(field, '2000');
    await user.click(button('Guardar'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(db.calls.find((c) => c.name === 'fin_set_budget')!.args).toMatchObject({ p_category: 'food' });
    expect(screen.getByText('de RD$ 2,000.00')).toBeInTheDocument();
    expect(button('Cambiar presupuesto')).toHaveFocus();
  });

  it('keeps the budget sheet out of the card of the figures, and its styles', async () => {
    const { user } = await setup();
    await user.click(button('Cambiar presupuesto'));
    expect(screen.getByRole('dialog').closest('.figure')).toBeNull();
  });
});

describe('reading the list', () => {
  it('says it is loading under a header that is already there', async () => {
    let held!: ReturnType<Db['hold']>;
    await setup(undefined, { prepare: (db) => (held = db.hold('fin_category_movements')) });
    expect(heading()).toHaveTextContent('Comida');
    expect(screen.getByText('RD$ 550.00')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Cargando gastos');
    expect(screen.queryByText(/no hay gastos/)).not.toBeInTheDocument();
    await act(async () => held.stop());
    await movement('Colmado Uno');
    expect(screen.queryByText('Cargando gastos')).not.toBeInTheDocument();
  });

  it('says when it could not be read, and tries again', async () => {
    const { user } = await setup(undefined, { prepare: (db) => db.fail('fin_category_movements') });
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron cargar los gastos.');
    await user.click(button('Volver a intentar'));
    await movement('Colmado Uno');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Gastos' })).toHaveFocus();
  });

  it('keeps an old list, says so and tries again', async () => {
    const { db, user } = await setup();
    await movement('Colmado Uno');
    db.fail('fin_category_movements');
    await act(async () => void seenAgain());
    expect(await screen.findByRole('alert')).toHaveTextContent('Esta lista puede estar desactualizada.');
    await movement('Colmado Uno');
    await user.click(button('Volver a intentar'));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(screen.getByRole('region', { name: 'Gastos' })).toHaveFocus();
  });

  it('shows only one notice when everything is old', async () => {
    const { db } = await setup();
    await movement('Colmado Uno');
    // First the list alone is old, and then the rest too.
    db.fail('fin_category_movements');
    await act(async () => void seenAgain());
    expect(await screen.findByText('Esta lista puede estar desactualizada.')).toBeInTheDocument();
    db.fail('fin_month_summary');
    // Coming back reads again at most every 30 seconds.
    vi.setSystemTime(Date.now() + 30_000);
    await act(async () => void seenAgain());
    expect(await screen.findByText('No se pudieron actualizar tus datos.')).toBeInTheDocument();
    expect(screen.queryByText('Esta lista puede estar desactualizada.')).not.toBeInTheDocument();
    await movement('Colmado Uno');
    await online();
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('never shows the answer of another month, however late it comes', async () => {
    const { db, user } = await setup({
      movements: [row('De enero'), row('De diciembre', { occurred_on: '2026-12-09' })],
    });
    await movement('De enero');
    const held = db.hold('fin_category_movements');
    await user.click(button('Mes anterior'));
    await waitFor(() => expect(month()).toHaveTextContent('Diciembre de 2026'));
    expect(screen.queryByText('De enero')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Cargando gastos');
    await user.click(button('Mes siguiente'));
    await waitFor(() => expect(month()).toHaveTextContent('Enero de 2027'));
    expect(reads(db).at(-2)!.args).toMatchObject({ p_month: DECEMBER });

    await act(async () => held.release(1));
    await movement('De enero');
    await act(async () => held.release(0));
    expect(screen.queryByText('De diciembre')).not.toBeInTheDocument();
  });

  it('changes the month of the whole app', async () => {
    const { user } = await setup();
    await user.click(button('Mes anterior'));
    await waitFor(() => expect(month()).toHaveTextContent('Diciembre de 2026'));
    expect(await screen.findByText('Este mes no hay gastos en Comida.')).toBeInTheDocument();
    await user.click(inicio());
    expect(month()).toHaveTextContent('Diciembre de 2026');
  });
});

describe('the sheet of a movement', () => {
  it('shows every detail', async () => {
    const { user } = await setup({
      movements: [
        row('Mercado de prueba con un nombre muy largo', {
          amount: 10,
          currency: 'USD',
          usd_rate: 62.5,
          own_percent: 50,
          occurred_at: '2027-01-18T19:45:00+00:00',
          source: 'email',
          estimated: true,
          note: 'Compra para la semana',
        }),
      ],
    });
    await user.click(await movement('Mercado'));
    expect(screen.getByRole('dialog', { name: 'Mercado de prueba con un nombre muy largo' })).toBeInTheDocument();
    expect(detail('Fecha')).toHaveTextContent('Lunes 18 de enero de 2027');
    expect(detail('Hora')).toHaveTextContent('3:45 p. m.');
    expect(detail('Cuenta')).toHaveTextContent('Visa de prueba');
    expect(detail('Cuenta')).toHaveTextContent('Banco Ejemplo');
    expect(detail('Cuenta')).toHaveTextContent('···1111 · ···2222');
    expect(detail('Tipo')).toHaveTextContent('Gasto');
    expect(detail('Monto original')).toHaveTextContent('US$ 10.00');
    expect(detail('Tasa usada')).toHaveTextContent('RD$ 62.50');
    expect(detail('Monto en pesos')).toHaveTextContent('RD$ 625.00');
    expect(detail('Tu parte (50 %)')).toHaveTextContent('RD$ 312.50');
    expect(detail('Origen')).toHaveTextContent('Leído del correo');
    expect(detail('Nota')).toHaveTextContent('Compra para la semana');
    expect(screen.getByText('Monto estimado')).toBeInTheDocument();
  });

  it('says what is not known and leaves out what does not apply', async () => {
    const { user } = await setup({
      movements: [row('Simple', { type: 'refund', account_id: null, status: 'held', source: 'fixed' })],
    });
    await user.click(await movement('Simple'));
    expect(detail('Hora')).toHaveTextContent('Hora desconocida');
    expect(detail('Cuenta')).toHaveTextContent('Sin cuenta');
    expect(detail('Tipo')).toHaveTextContent('Devolución');
    expect(detail('Monto en pesos')).toHaveTextContent('−RD$ 100.00');
    expect(detail('Origen')).toHaveTextContent('Cobro fijo');
    expect(detail('Sin contar')).toHaveTextContent('Retenido');
    const sheet = within(screen.getByRole('dialog'));
    for (const absent of [/Tasa usada/, /Tu parte/, /Nota/, /Monto estimado/]) {
      expect(sheet.queryByText(absent)).not.toBeInTheDocument();
    }
  });

  it('says that the rate is missing, and that it was written by hand', async () => {
    const { user } = await setup({ rates: {}, movements: [row('Sin tasa', { currency: 'USD' })] });
    await user.click(await movement('Sin tasa'));
    expect(detail('Tasa usada')).toHaveTextContent('Falta la tasa del dólar');
    expect(detail('Monto en pesos')).toHaveTextContent('Falta la tasa del dólar');
    expect(detail('Origen')).toHaveTextContent('Anotado a mano');
  });

  it('calls a debt payment by its name, in the row and in the sheet', async () => {
    const { user } = await setup({ movements: [row('Cuota', { type: 'debt_payment' })] });
    const paid = await movement('Cuota');
    expect(paid).toHaveTextContent('Pago de deuda');
    await user.click(paid);
    expect(detail('Tipo')).toHaveTextContent('Pago de deuda');
  });

  it('gives both reasons for one held and without a rate', async () => {
    const { user } = await setup({ rates: {}, movements: [row('Doble', { status: 'held', currency: 'USD' })] });
    const both = await movement('Doble');
    expect(both).toHaveTextContent('Sin contar: retenido · falta la tasa del dólar');
    await user.click(both);
    expect(detail('Sin contar')).toHaveTextContent('Retenido · Falta la tasa del dólar');
  });

  /** As coming back to the app: everything is read again. */
  const readAgain = () => act(async () => void seenAgain());

  it('shows what a new read says while it is open', async () => {
    const { db, user } = await setup({ movements: [row('Antes')] });
    await user.click(await movement('Antes'));
    const held = db.hold('fin_category_movements');
    db.movements[0]!.merchant = 'Después';
    await readAgain();
    expect(screen.getByRole('dialog', { name: 'Antes' })).toBeInTheDocument();
    await act(async () => held.stop());
    expect(await screen.findByRole('dialog', { name: 'Después' })).toBeInTheDocument();
  });

  it('keeps the last it saw of a movement when the month changes under it', async () => {
    const { db, user } = await setup({ movements: [row('Antes')] });
    await user.click(await movement('Antes'));
    db.movements[0]!.merchant = 'Después';
    await readAgain();
    await screen.findByRole('dialog', { name: 'Después' });

    const held = db.hold('fin_category_movements');
    vi.setSystemTime(new Date('2027-02-01T08:00:00-04:00'));
    await readAgain();
    await waitFor(() => expect(month()).toHaveTextContent('Febrero de 2027'));
    // Loading, and then a month where it is not.
    expect(screen.getByRole('dialog', { name: 'Después' })).toBeInTheDocument();
    await act(async () => held.stop());
    expect(await screen.findByText('Este mes no hay gastos en Comida.')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Después' })).toBeInTheDocument();
  });

  it.each([false, true])('gives the focus back to its row (StrictMode: %s)', async (strict) => {
    const { user } = await setup(undefined, { strict });
    await user.click(await movement('Colmado Uno'));
    expect(screen.getByRole('heading', { name: 'Colmado Uno' })).toHaveFocus();
    await user.click(button('Cerrar'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await movement('Colmado Uno')).toHaveFocus();
  });
});

describe('changing the category of an expense', () => {
  const choice = () => within(screen.getByRole('dialog')).getByRole('combobox', { name: 'Categoría' });
  const always = () => screen.queryByRole('checkbox', { name: 'Usar siempre para este comercio' });
  const options = () => within(choice()).getAllByRole<HTMLOptionElement>('option');
  const save = () => button('Guardar');
  const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  const saves = (db: Db) => db.calls.filter((c) => c.name === 'fin_set_movement_category');
  const list = () => screen.getByRole('region', { name: 'Gastos' });
  const rows = () => [...document.querySelectorAll('.movement .name')].map((name) => name.textContent);

  async function openRow(more?: Seed, { merchant = 'Colmado Uno', path = '/categoria/food' } = {}) {
    const found = await setup(more, { path });
    await found.user.click(await movement(merchant));
    return found;
  }

  it('offers the active categories, with the one it has chosen', async () => {
    await openRow();
    expect(options().map((o) => o.textContent)).toEqual(['Comida', 'Transporte']);
    expect(choice()).toHaveValue('food');
  });

  it('moves the expense, with the new totals here, in Inicio and in Gráficas', async () => {
    const { db, user } = await openRow();
    await user.selectOptions(choice(), 'ride');
    await user.click(save());
    await closed();
    expect(saves(db).map((c) => c.args)).toEqual([
      { p_movement: 'Colmado Uno', p_category: 'ride', p_always: false },
    ]);
    await waitFor(() => expect(rows()).toEqual(['Mercado Tres', 'Cafetería Dos']));
    expect(screen.getByText('Llevas gastado').parentElement).toHaveTextContent('RD$ 450.00');
    // The row that had the focus is gone: the list takes it.
    expect(list()).toHaveFocus();

    await user.click(inicio());
    expect(main().getByRole('link', { name: /^Transporte/ })).toHaveAccessibleName(/RD\$.100\.00/);
    expect(main().getByRole('link', { name: /^Comida/ })).toHaveAccessibleName(/RD\$.450\.00/);

    await user.click(within(screen.getByRole('navigation')).getByRole('link', { name: 'Gráficas' }));
    const ring = await screen.findByRole('region', { name: 'En qué se fue más' });
    await waitFor(() => expect(ring).toHaveTextContent('Transporte'));
    expect(ring).toHaveTextContent('100.00');
  });

  it('gives the focus to its row when it stays where it was', async () => {
    const { user } = await openRow();
    await user.click(save());
    await closed();
    expect(await movement('Colmado Uno')).toHaveFocus();
  });

  it('has the switch off on every opening, and saves a rule with it on', async () => {
    const { db, user } = await openRow();
    expect(always()).not.toBeChecked();
    expect(always()).toHaveAccessibleDescription(
      'Los próximos gastos cuyo comercio contenga «Colmado Uno» irán a la categoría elegida. Los ya guardados no cambian.',
    );
    await user.click(always()!);
    await user.click(button('Cerrar'));
    await user.click(await movement('Colmado Uno'));
    expect(always()).not.toBeChecked();

    await user.selectOptions(choice(), 'ride');
    await user.click(always()!);
    await user.click(save());
    await closed();
    expect(saves(db)[0]!.args).toMatchObject({ p_category: 'ride', p_always: true });
    expect((await db.client.from('fin_rules').select('contains, category_id')).data).toEqual([
      { contains: 'Colmado Uno', category_id: 'ride' },
    ]);
  });

  it('names the text of the rule as it is stored: without outer spaces, up to 60 characters', async () => {
    const stored = `Comercio ${'x'.repeat(50)}`;
    await openRow({ movements: [row('a', { merchant: ` \u00a0${stored} y lo que sobra` })] }, { merchant: 'Comercio' });
    expect(stored).toHaveLength(59);
    // The sixtieth is the space, which is not kept at the end.
    expect(always()!.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(always()!.getAttribute('aria-describedby')!)!.textContent).toContain(`«${stored}»`);
  });

  it('keeps showing the chosen category when it is archived on another device', async () => {
    const { db, user } = await openRow();
    await user.selectOptions(choice(), 'ride');
    await db.client.rpc('fin_archive_category', { p_id: 'ride', p_archived: true });
    await act(async () => void seenAgain());
    await waitFor(() => expect(options().map((o) => o.textContent)).toContain('Transporte (archivada)'));
    expect(choice()).toHaveValue('ride');
    expect(within(choice()).getByRole<HTMLOptionElement>('option', { name: 'Transporte (archivada)' }).disabled).toBe(true);
    await user.click(save());
    expect(screen.getByRole('alert')).toHaveTextContent('Esta categoría está archivada. Elige otra.');
    expect(saves(db)).toHaveLength(0);
  });

  it('has no switch without a merchant', async () => {
    await openRow({ movements: [row('a', { merchant: '' })] }, { merchant: 'Sin nombre' });
    expect(choice()).toHaveValue('food');
    expect(always()).not.toBeInTheDocument();
  });

  it('shows an archived category, which cannot be chosen anew', async () => {
    const { db, user } = await openRow(
      { movements: [row('Viejo', { category_id: 'old' })] },
      { merchant: 'Viejo', path: '/categoria/old' },
    );
    expect(choice()).toHaveValue('old');
    expect(options().map((o) => [o.textContent, o.disabled])).toEqual([
      ['Antigua (archivada)', true],
      ['Comida', false],
      ['Transporte', false],
    ]);
    await user.click(save());
    expect(screen.getByRole('alert')).toHaveTextContent('Esta categoría está archivada. Elige otra.');
    expect(choice()).toHaveFocus();
    expect(saves(db)).toHaveLength(0);
  });

  it('gives a category to one without, reached from Inicio', async () => {
    const { db, user } = await setup(
      { movements: [row('Suelto', { category_id: null })], spent: { [`${JANUARY}|null`]: 100 } },
      { path: '/' },
    );
    await user.click(main().getByRole('link', { name: /^Sin categoría/ }));
    await user.click(await movement('Suelto'));
    expect(options()[0]).toHaveTextContent('Sin categoría');
    expect(options()[0]!.disabled).toBe(true);
    await user.click(save());
    expect(screen.getByRole('alert')).toHaveTextContent('Elige una categoría.');
    expect(saves(db)).toHaveLength(0);

    await user.selectOptions(choice(), 'food');
    await user.click(save());
    await closed();
    expect(await screen.findByText('Este mes no hay gastos en Sin categoría.')).toBeInTheDocument();
    expect(list()).toHaveFocus();
    await user.click(inicio());
    expect(main().queryByRole('link', { name: /^Sin categoría/ })).not.toBeInTheDocument();
  });

  it('sends one save for a double tap', async () => {
    const { db, user } = await openRow();
    await user.selectOptions(choice(), 'ride');
    const held = db.hold('fin_set_movement_category');
    const form = save().closest('form')!;
    await act(async () => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(button('Guardando')).toBeDisabled();
    await act(async () => held.stop());
    await closed();
    expect(saves(db)).toHaveLength(1);
  });

  it.each([
    ['moved', (db: Db) => (db.movements[0]!.category_id = 'ride')],
    ['renamed', (db: Db) => (db.movements[0]!.merchant = 'Otro nombre')],
  ])('does not save over one %s on another device', async (_, change) => {
    const { db, user } = await openRow();
    await user.selectOptions(choice(), 'ride');
    change(db);
    await act(async () => void seenAgain());
    await user.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Este gasto cambió mientras lo editabas. Ciérralo y ábrelo de nuevo.',
    );
    expect(saves(db)).toHaveLength(0);
  });

  it('saves when the month moved on under the sheet', async () => {
    const { db, user } = await openRow();
    await user.selectOptions(choice(), 'ride');
    vi.setSystemTime(new Date('2027-02-01T08:00:00-04:00'));
    await act(async () => void seenAgain());
    await waitFor(() => expect(month()).toHaveTextContent('Febrero de 2027'));
    await user.click(save());
    await closed();
    expect(saves(db)).toHaveLength(1);
  });

  it('sends nothing once the account changed', async () => {
    const { db, auth, user } = await openRow();
    await user.selectOptions(choice(), 'ride');
    const held = db.hold('fin_category_movements');
    await act(async () => void seenAgain());
    await user.click(save());
    await act(async () => auth.emit('SIGNED_IN', sessionFor('user-b')));
    await act(async () => held.stop());
    expect(saves(db)).toHaveLength(0);
  });

  it.each([
    ['not_found', 'Eso ya no está. Revisa la pantalla e inténtalo otra vez.'],
    ['category_archived', 'Esta categoría está archivada. Recupérala para usarla.'],
    ['invalid_type', 'Este movimiento no lleva categoría.'],
    ['missing_value', 'Falta un dato para guardar. Revísalo e inténtalo otra vez.'],
    [
      'invalid_merchant',
      'El nombre de este comercio es muy corto para usarlo siempre. Apaga esa opción y guarda solo este gasto.',
    ],
  ])('says why the database refused with %s', async (message, said) => {
    expect(errorMessage({ code: 'P0001', message })).toBe(said);
    const { db, user } = await openRow();
    await user.selectOptions(choice(), 'ride');
    db.fail('fin_set_movement_category', { code: 'P0001', message });
    await user.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent(said);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(choice()).toHaveValue('ride');
  });
});

describe('why to look at a movement', () => {
  const reviewed = (review: string[], extra: Row = {}) => ({ movements: [row('Dudoso', { review, ...extra })] });
  async function openIt(more: Seed, prepare?: (db: Db) => void) {
    const found = await setup(more, { prepare });
    await found.user.click(await movement('Dudoso'));
    return found;
  }

  it.each([
    ['category', 'Ninguna regla reconoció el comercio.'],
    ['refund', 'No se encontró la compra de esta devolución, ni una regla para el comercio.'],
    ['unknown_destination', 'No se sabe si el dinero fue a una cuenta tuya.'],
    ['unknown_ending', 'No se reconoció en cuál de tus cuentas fue.'],
    ['high_amount', 'Es un monto alto.'],
    ['duplicate', 'Puede estar repetido: se parece a otro ya guardado.'],
    ['something_new', 'Conviene revisarlo.'],
  ])('says in words what %s means', async (reason, words) => {
    await openIt(reviewed([reason]));
    await waitFor(() => expect(detail('Para revisar')).toHaveTextContent(words));
  });

  it('says that one held for its unknown account is not counted, and a new category does not count it', async () => {
    const { db, user } = await openIt(reviewed(['unknown_ending'], { status: 'held' }));
    await waitFor(() =>
      expect(detail('Para revisar')).toHaveTextContent(
        'No se reconoció en cuál de tus cuentas fue, así que no se cuenta.',
      ),
    );
    expect(detail('Sin contar')).toHaveTextContent('Retenido');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Categoría' }), 'ride');
    await user.click(button('Guardar'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(db.movements[0]).toMatchObject({ category_id: 'ride', status: 'held' });
    await user.click(inicio());
    await user.click(main().getByRole('link', { name: /^Transporte/ }));
    expect(await movement('Dudoso')).toHaveTextContent('Sin contar: retenido');
  });

  it.each([
    ['counted', ['unknown_ending']],
    // Held as a possible repeat: the account is not why.
    ['held', ['unknown_ending', 'duplicate']],
  ])('does not blame the account when it is %s with %j', async (status, review) => {
    await openIt(reviewed(review, { status }));
    await waitFor(() => expect(detail('Para revisar')).toHaveTextContent('cuentas fue.'));
    expect(detail('Para revisar')).not.toHaveTextContent('no se cuenta');
  });

  it('gives every reason, and no way to resolve them', async () => {
    await openIt(reviewed(['duplicate', 'high_amount'], { status: 'held' }));
    await waitFor(() => expect(detail('Para revisar')!.children).toHaveLength(2));
    const buttons = within(screen.getByRole('dialog')).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['Cerrar', 'Guardar']);
  });

  it('says nothing for one with nothing to look at', async () => {
    const { db } = await openIt(reviewed([]));
    expect(db.calls.find((c) => c.name === 'fin_movement_reviews')!.args).toEqual({
      p_month: JANUARY,
      p_category: 'food',
    });
    expect(within(screen.getByRole('dialog')).queryByText('Para revisar')).not.toBeInTheDocument();
  });

  it('keeps the detail working when the reasons cannot be read', async () => {
    const { db, user } = await openIt(reviewed(['category']), (db) => db.fail('fin_movement_reviews'));
    expect(screen.getByText('No se pudo comprobar si hay algo que revisar.')).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Categoría' }), 'ride');
    await user.click(button('Guardar'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(db.movements[0]!.category_id).toBe('ride');
  });
});

describe('going in and out of a category', () => {
  /** jsdom does not scroll: the position is made up, and what the app asks for is kept. */
  function scrolling() {
    let y = 0;
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
    const asked = vi.spyOn(window, 'scrollTo').mockImplementation(((_: number, top: number) => {
      y = top;
    }) as typeof window.scrollTo);
    return {
      asked,
      to(top: number) {
        y = top;
        fireEvent.scroll(window);
      },
    };
  }

  /** jsdom lays nothing out: every row of the list is made to be at this height. */
  function rowsAt(top: number) {
    const real = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.matches('a.budget') ? new DOMRect(0, top, 300, 72) : real.call(this);
    });
    const brought = vi.fn();
    // jsdom has no scrollIntoView to spy on.
    Element.prototype.scrollIntoView = brought;
    return brought;
  }
  afterEach(() => {
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  it.each([
    ['below the screen', 2000, 1],
    ['above it', -500, 1],
    ['in sight', 300, 0],
  ])('brings the row it returns to into view only when it is %s', async (_, top, times) => {
    const brought = rowsAt(top);
    // As after reloading inside the category: how far down Inicio was is not known.
    const { user } = await setup();
    await user.click(inicio());
    await waitFor(() => expect(main().getByRole('link', { name: /^Comida/ })).toHaveFocus());
    expect(brought).toHaveBeenCalledTimes(times);
  });

  it('restores the position before it listens to the scroll again', async () => {
    const scroll = scrolling();
    const { user } = await setup(undefined, { path: '/' });
    scroll.to(640);
    await user.click(main().getByRole('link', { name: /^Comida/ }));
    const listen = vi.spyOn(window, 'addEventListener');
    scroll.asked.mockClear();
    await user.click(inicio());

    const at = listen.mock.calls.findIndex(([type]) => type === 'scroll');
    expect(at).toBeGreaterThan(-1);
    expect(scroll.asked).toHaveBeenCalledWith(0, 640);
    expect(scroll.asked.mock.invocationCallOrder[0]!).toBeLessThan(listen.mock.invocationCallOrder[at]!);
  });

  it('starts at the top with focus on the heading also when going forward', async () => {
    const scroll = scrolling();
    const { user } = await setup(undefined, { path: '/' });
    await user.click(main().getByRole('link', { name: /^Comida/ }));
    await act(async () => window.history.back());
    await waitFor(() => expect(heading()).toHaveTextContent('Inicio'));
    scroll.asked.mockClear();

    await act(async () => window.history.forward());
    await waitFor(() => expect(heading()).toHaveTextContent('Comida'));
    expect(heading()).toHaveFocus();
    expect(scroll.asked).toHaveBeenLastCalledWith(0, 0);
  });

  it.each([
    ['the link', async (user: ReturnType<typeof userEvent.setup>) => user.click(main().getByRole('link', { name: 'Inicio' }))],
    ['the menu', async (user: ReturnType<typeof userEvent.setup>) => user.click(inicio())],
    ['the Back button', async () => act(async () => window.history.back())],
  ])('starts at the top, and returns by %s to where Inicio was', async (_, back) => {
    const scroll = scrolling();
    const { user } = await setup(undefined, { path: '/' });
    scroll.to(640);
    await user.click(main().getByRole('link', { name: /^Comida/ }));
    expect(window.location.pathname).toBe('/categoria/food');
    expect(scroll.asked).toHaveBeenLastCalledWith(0, 0);
    expect(heading()).toHaveFocus();
    // Moving inside the category says nothing about Inicio.
    scroll.to(90);

    await back(user);
    await waitFor(() => expect(heading()).toHaveTextContent('Inicio'));
    expect(scroll.asked).toHaveBeenLastCalledWith(0, 640);
    // The focus is given after the screen is on the page.
    await waitFor(() => expect(main().getByRole('link', { name: /^Comida/ })).toHaveFocus());
  });
});
