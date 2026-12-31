import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { AMOUNT_PROBLEM } from '@/finance/money';
import { createFakeAuth, session } from '@/test/fakeAuth';
import { createFakeDb, type Seed } from '@/test/fakeDb';

const config = { ok: true, url: 'https://example.supabase.co', key: 'test-key' } as const;
const JANUARY = '2027-01-01';

const CATEGORIES = [
  { id: 'food', name: 'Comida', icon: 'cubiertos' },
  { id: 'ride', name: 'Transporte', icon: 'maletin' },
];
const seed = (more: Seed = {}): Seed => ({
  categories: CATEGORIES,
  budgets: { [`${JANUARY}|food`]: 1000 },
  spent: { [`${JANUARY}|food`]: 550 },
  ...more,
});

async function setup(more?: Seed, { strict = false } = {}) {
  const db = createFakeDb(seed(more));
  const auth = createFakeAuth(session, db);
  const app = <App config={config} client={auth.client} />;
  render(strict ? <StrictMode>{app}</StrictMode> : app);
  await screen.findByRole('navigation');
  return { db, user: userEvent.setup() };
}

/** The large figure with the words before it. */
const figure = (words: string) => screen.getByText(words).parentElement!;
// The month is the first of its level: an open sheet has its title after it.
const month = () => screen.getAllByRole('heading', { level: 2 })[0]!;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const previous = () => button('Mes anterior');
const next = () => button('Mes siguiente');
const dialog = () => screen.queryByRole('dialog');
const budgetCalls = (db: ReturnType<typeof createFakeDb>) => db.calls.filter((c) => c.name === 'fin_set_budget');

/** Budgets are changed on the screen of their category. */
async function openBudget(user: ReturnType<typeof userEvent.setup>, name = 'Comida') {
  await user.click(screen.getByRole('link', { name: new RegExp(`^${name}`) }));
  await user.click(button('Cambiar presupuesto'));
}
const link = (name: string | RegExp) => screen.getByRole('link', { name });
const goHome = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(within(screen.getByRole('main')).getByRole('link', { name: 'Inicio' }));

async function fill(user: ReturnType<typeof userEvent.setup>, value: string) {
  const field = screen.getByLabelText('Presupuesto');
  await user.clear(field);
  if (value) await user.type(field, value);
  await user.click(button('Guardar'));
}

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-20T12:00:00-04:00'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** jsdom lacks this of a browser: while a modal dialog is open, nothing outside it takes focus. */
function keepFocusInModals() {
  const focus = HTMLElement.prototype.focus;
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options) {
    const modal = document.querySelector('dialog[open]');
    if (!modal || modal.contains(this)) focus.call(this, options);
  });
}

describe('the month', () => {
  it('says what is left, of how much and for how many days', async () => {
    await setup();
    expect(month()).toHaveTextContent('Enero de 2027');
    expect(figure('Te quedan')).toHaveTextContent('Te quedan RD$ 450.00');
    expect(screen.getByText('de RD$ 1,000.00 · 12 días')).toBeInTheDocument();
  });

  it('counts one day less after midnight, even if nothing can be read', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2027-01-20T23:59:00-04:00'));
    await setup();
    expect(screen.getByText('de RD$ 1,000.00 · 12 días')).toBeInTheDocument();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await act(async () => void (await vi.advanceTimersByTimeAsync(61_000)));
    expect(screen.getByText('de RD$ 1,000.00 · 11 días')).toBeInTheDocument();
  });

  it('says one day on the last one', async () => {
    vi.setSystemTime(new Date('2027-01-31T23:00:00-04:00'));
    await setup();
    expect(screen.getByText('de RD$ 1,000.00 · 1 día')).toBeInTheDocument();
  });

  it('says by how much a budget was exceeded', async () => {
    await setup({ spent: { [`${JANUARY}|food`]: 1040 } });
    expect(figure('Te pasaste por')).toHaveTextContent('Te pasaste por RD$ 40.00');
    const row = link('Comida: RD$ 1,040.00 de RD$ 1,000.00, te pasaste por RD$ 40.00');
    expect(row).toHaveTextContent('Te pasaste por RD$ 40.00');
    expect(row.querySelector<HTMLElement>('.bar > span')!.style.width).toBe('100%');
  });

  it('says what was spent when there is no budget at all', async () => {
    await setup({ budgets: {} });
    expect(figure('Llevas gastado')).toHaveTextContent('Llevas gastado RD$ 550.00');
    expect(screen.getByText('Ponle un presupuesto a cada categoría para ver cuánto te queda.')).toBeInTheDocument();
    expect(link('Comida: RD$ 550.00, sin presupuesto').querySelector('.bar')).toBeNull();
  });

  it('shows each category with its budget and a decorative bar', async () => {
    await setup();
    const bar = link('Comida: RD$ 550.00 de RD$ 1,000.00').querySelector('.bar')!;
    expect(bar).toHaveAttribute('aria-hidden', 'true');
    expect(bar.querySelector<HTMLElement>('span')!.style.width).toBe('55%');
  });

  it('mentions what is not being counted', async () => {
    await setup({ held: 1 });
    expect(screen.getByText('1 movimiento sin contar')).toBeInTheDocument();
  });

  it('counts several of them in plural', async () => {
    await setup({ held: 2 });
    expect(screen.getByText('2 movimientos sin contar')).toBeInTheDocument();
  });

  const LINK = 'Ver los que no tienen categoría';
  const loose = {
    id: 'm1',
    type: 'expense',
    amount: 100,
    occurred_on: '2027-01-18',
    merchant: 'Comercio Ajeno',
    status: 'held',
  };

  it('links from what is not counted to what has no category', async () => {
    const { user } = await setup({ held: 1, movements: [loose] });
    const card = screen.getByText('1 movimiento sin contar').closest<HTMLElement>('.card')!;
    await user.click(await within(card).findByRole('link', { name: LINK }));
    expect(window.location.pathname).toBe('/categoria/sin-categoria');
    expect(await screen.findByRole('button', { name: /Comercio Ajeno/ })).toBeInTheDocument();
  });

  it('has no such link when everything has a category', async () => {
    const { db } = await setup({ held: 1, movements: [{ ...loose, category_id: 'food' }] });
    await waitFor(() => expect(db.names()).toContain('fin_category_movements'));
    expect(screen.queryByRole('link', { name: LINK })).not.toBeInTheDocument();
  });

  it('keeps the link when it cannot be told whether there is something', async () => {
    const db = createFakeDb(seed({ held: 1 }));
    db.fail('fin_category_movements');
    render(<App config={config} client={createFakeAuth(session, db).client} />);
    expect(await screen.findByRole('link', { name: LINK })).toBeInTheDocument();
  });

  it('asks for the rate when there are dollars without one', async () => {
    await setup({ missingRate: true });
    expect(screen.getByRole('link', { name: 'Escribe la tasa del dólar' })).toHaveAttribute('href', '/ajustes');
  });

  it('keeps quiet when nothing is missing', async () => {
    await setup();
    expect(screen.queryByText(/sin contar/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Escribe la tasa del dólar' })).not.toBeInTheDocument();
  });

  it('goes to the previous month and back, not beyond the current one', async () => {
    const { db, user } = await setup();
    expect(next()).toBeDisabled();

    const held = db.hold('fin_month_summary');
    await user.click(previous());
    expect(previous()).toHaveAttribute('aria-disabled', 'true');
    expect(next()).toBeDisabled();
    await act(async () => held.stop());

    expect(month()).toHaveTextContent('Diciembre de 2026');
    expect(figure('Gastaste')).toHaveTextContent('Gastaste RD$ 0.00');
    expect(previous()).toBeEnabled();
    await user.click(next());
    await waitFor(() => expect(month()).toHaveTextContent('Enero de 2027'));
    expect(next()).toBeDisabled();
  });

  it('keeps the keyboard on the month buttons while a month loads', async () => {
    const { db, user } = await setup();
    const held = db.hold('fin_month_summary');
    const reads = () => db.names().filter((name) => name === 'fin_month_summary').length;
    previous().focus();
    await user.keyboard('{Enter}');

    expect(previous()).toHaveFocus();
    expect(previous()).toBeEnabled();
    expect(previous()).toHaveAttribute('aria-disabled', 'true');
    const sent = reads();
    await user.keyboard('{Enter}');
    expect(reads()).toBe(sent);

    await act(async () => held.stop());
    expect(month()).toHaveTextContent('Diciembre de 2026');
    expect(previous()).toHaveFocus();
    expect(previous()).not.toHaveAttribute('aria-disabled');
  });

  it('moves the focus on when going forward disables the button that had it', async () => {
    const { user } = await setup();
    await user.click(previous());
    await waitFor(() => expect(month()).toHaveTextContent('Diciembre de 2026'));
    next().focus();
    await user.keyboard('{Enter}');

    await waitFor(() => expect(month()).toHaveTextContent('Enero de 2027'));
    expect(next()).toBeDisabled();
    expect(previous()).toHaveFocus();
  });

  it('speaks of a past month in the past', async () => {
    const { user } = await setup({ budgets: { '2026-12-01|food': 800 }, spent: { '2026-12-01|food': 300 } });
    await user.click(previous());
    await waitFor(() => expect(month()).toHaveTextContent('Diciembre de 2026'));
    expect(figure('Te quedaron')).toHaveTextContent('Te quedaron RD$ 500.00');
    expect(screen.getByText('de RD$ 800.00', { selector: 'p' })).toBeInTheDocument();
  });

  it('says when a month could not be loaded, and stays', async () => {
    const { db, user } = await setup();
    db.fail('fin_month_summary');
    await user.click(previous());
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar ese mes. Inténtalo de nuevo.');
    expect(month()).toHaveTextContent('Enero de 2027');
    await user.click(previous());
    await waitFor(() => expect(month()).toHaveTextContent('Diciembre de 2026'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers to start when there are no categories', async () => {
    const { db, user } = await setup({ categories: [], budgets: {}, spent: {} });
    await user.click(button('Empezar'));
    expect(db.names()).toContain('fin_start');
  });

  it('says why it could not start', async () => {
    const { db, user } = await setup({ categories: [], budgets: {}, spent: {} });
    db.fail('fin_start');
    await user.click(button('Empezar'));
    expect(await screen.findByRole('alert')).toHaveTextContent('No sabemos si se guardó.');
  });
});

describe('budgets', () => {
  it.each([false, true])('is not saved over one changed elsewhere (still being read: %s)', async (slow) => {
    const { db, user } = await setup();
    await openBudget(user);
    const field = screen.getByLabelText('Presupuesto');
    await user.clear(field);
    await user.type(field, '700');
    await db.client.rpc('fin_set_budget', { p_category: 'food', p_month: JANUARY, p_amount: '900' });
    const held = slow ? db.hold('fin_month_summary') : null;
    await act(async () => {
      vi.setSystemTime(Date.now() + 30_000);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await user.click(button('Guardar'));
    await act(async () => held?.stop());
    expect(screen.getByRole('alert')).toHaveTextContent('Este presupuesto cambió mientras lo editabas.');
    expect(field).toHaveValue('700');
    expect(budgetCalls(db)).toHaveLength(1);
  });

  it('changes a budget from its category', async () => {
    const { db, user } = await setup();
    await openBudget(user);
    expect(screen.getByRole('dialog', { name: 'Comida' })).toBeInTheDocument();
    expect(screen.getByLabelText('Presupuesto')).toHaveValue('1,000.00');
    expect(screen.getByText('Vale para enero de 2027 y los siguientes.')).toBeInTheDocument();

    await fill(user, '1200');
    expect(budgetCalls(db)).toEqual([
      { name: 'fin_set_budget', args: { p_category: 'food', p_month: JANUARY, p_amount: '1200.00' } },
    ]);
    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
    await goHome(user);
    expect(figure('Te quedan')).toHaveTextContent('RD$ 650.00');
  });

  it('starts empty without a budget, and saves an empty field as zero', async () => {
    const { db, user } = await setup();
    await openBudget(user, 'Transporte');
    expect(screen.getByLabelText('Presupuesto')).toHaveValue('');
    await fill(user, '');
    expect(budgetCalls(db)[0]!.args).toMatchObject({ p_category: 'ride', p_amount: '0.00' });
    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
  });

  it.each(['1.234,50', 'US$ 20'])('does not save an amount it cannot read: %s', async (typed) => {
    const { db, user } = await setup();
    await openBudget(user);
    await fill(user, typed);
    expect(screen.getByRole('alert')).toHaveTextContent(AMOUNT_PROBLEM);
    const field = screen.getByLabelText('Presupuesto');
    expect(field).toHaveValue(typed);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(`RD$ ${AMOUNT_PROBLEM}`);
    expect(field).toHaveFocus();
    // Also the second time, with the same message already there.
    await user.click(button('Guardar'));
    expect(field).toHaveFocus();
    expect(budgetCalls(db)).toHaveLength(0);
  });

  it('saves in the month it was opened in, even if the month on screen changes', async () => {
    const { db, user } = await setup();
    await openBudget(user);
    vi.setSystemTime(new Date('2027-02-01T08:00:00-04:00'));
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(month()).toHaveTextContent('Febrero de 2027'));

    expect(screen.getByText('Vale para enero de 2027 y los siguientes.')).toBeInTheDocument();
    await fill(user, '900');
    expect(budgetCalls(db)[0]!.args).toMatchObject({ p_month: JANUARY });
  });

  it('cannot be closed while it saves', async () => {
    const { db, user } = await setup();
    await openBudget(user);
    const held = db.hold('fin_set_budget');
    await fill(user, '900');
    const sheet = screen.getByRole<HTMLDialogElement>('dialog');

    expect(button('Cerrar')).toBeDisabled();
    fireEvent.click(sheet);
    await user.keyboard('{Escape}');
    expect(dialog()).toBeInTheDocument();
    // A browser may close a dialog despite a refused cancel: it is opened again.
    sheet.open = false;
    fireEvent(sheet, new Event('close'));
    expect(sheet.open).toBe(true);

    await act(async () => held.stop());
    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
  });

  it.each([
    ['the button', async (user: ReturnType<typeof userEvent.setup>) => user.click(button('Cerrar'))],
    ['Escape', async (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}')],
    ['the backdrop', async () => void fireEvent.click(screen.getByRole('dialog'))],
  ])('closes with %s when nothing is being saved', async (_, close) => {
    const { user } = await setup();
    await openBudget(user);
    await close(user);
    expect(dialog()).not.toBeInTheDocument();
  });

  it('forgets a sheet the browser closed by itself', async () => {
    const { user } = await setup();
    await openBudget(user);
    const sheet = screen.getByRole<HTMLDialogElement>('dialog');
    sheet.open = false;
    fireEvent(sheet, new Event('close'));
    expect(document.querySelector('dialog')).toBeNull();
  });

  describe.each([false, true])('focus when a sheet closes (StrictMode: %s)', (strict) => {
    async function open() {
      keepFocusInModals();
      const context = await setup(undefined, { strict });
      await openBudget(context.user);
      expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'Comida' })).toHaveFocus();
      return context;
    }

    it('returns to its button after cancelling', async () => {
      const { user } = await open();
      await user.click(button('Cerrar'));
      expect(dialog()).not.toBeInTheDocument();
      expect(button('Cambiar presupuesto')).toHaveFocus();
    });

    it('returns to its button after saving', async () => {
      const { user } = await open();
      await fill(user, '1200');
      await waitFor(() => expect(dialog()).not.toBeInTheDocument());
      expect(button('Cambiar presupuesto')).toHaveFocus();
    });
  });

  it('opens the screen of every category, also without one and archived', async () => {
    await setup({
      categories: [...CATEGORIES, { id: 'old', name: 'Antigua', icon: 'caja', archived_at: '2027-01-02T00:00:00Z' }],
      spent: { [`${JANUARY}|null`]: 75, [`${JANUARY}|old`]: 20 },
    });
    expect(link(/^Comida/)).toHaveAttribute('href', '/categoria/food');
    expect(link('Sin categoría: RD$ 75.00')).toHaveAttribute('href', '/categoria/sin-categoria');
    expect(link('Antigua: RD$ 20.00, sin presupuesto, archivada')).toHaveAttribute('href', '/categoria/old');
    expect(screen.getByText('archivada')).toHaveClass('muted');
  });
});

describe('the mail warning', () => {
  const mail = (more: Record<string, unknown>) => ({
    mail: { connected: true, last_read_at: '2027-01-18T15:45:00-04:00', last_email_at: '2027-01-17T09:05:00-04:00', ...more },
  });
  const notice = () => screen.queryByRole('link', { name: 'Revisar en Ajustes' })?.parentElement;
  const said = () => notice()?.textContent?.replace(/\u00a0/g, ' ');

  it('says since when the app has not read the email, and links to Ajustes', async () => {
    await setup(mail({ late: true }));
    expect(await screen.findByRole('link', { name: 'Revisar en Ajustes' })).toHaveAttribute('href', '/ajustes');
    expect(said()).toContain('La app no ha leído tu correo desde el lunes 18 de enero, 3:45 p. m.');
  });

  it('says since when no bank has sent a notice', async () => {
    await setup(mail({ silent: true }));
    await screen.findByRole('link', { name: 'Revisar en Ajustes' });
    expect(said()).toContain('No llegan avisos de ningún banco desde el domingo 17 de enero, 9:05 a. m.');
  });

  it('says only that it is late when both are so', async () => {
    await setup(mail({ late: true, silent: true }));
    await screen.findByRole('link', { name: 'Revisar en Ajustes' });
    expect(said()).toContain('La app no ha leído tu correo');
    expect(said()).not.toContain('avisos');
  });

  it.each([
    [{ late: true, last_read_at: null }, 'La app todavía no ha leído tu correo.'],
    [{ silent: true, last_email_at: null }, 'Todavía no ha llegado ningún aviso de un banco.'],
  ])('manages without a date: %o', async (status, words) => {
    await setup(mail(status));
    await screen.findByRole('link', { name: 'Revisar en Ajustes' });
    expect(said()).toContain(words);
  });

  it.each([
    ['never connected', { mail: { connected: false, late: true, silent: true } }],
    ['all is well', mail({})],
  ])('says nothing when %s', async (_, more) => {
    const { db } = await setup(more);
    await waitFor(() => expect(db.names()).toContain('fin_mail_status'));
    expect(notice()).toBeUndefined();
  });

  const UNREAD = 'Llegaron avisos de tus bancos que la app no entendió.';

  it.each([true, false])('says that some notices were not understood, connected: %s', async (connected) => {
    const { user } = await setup(mail({ connected, unread_recent: true }));
    const words = await screen.findByText(UNREAD, { exact: false });
    await user.click(within(words).getByRole('link', { name: 'Ver cuáles en Ajustes' }));
    expect(window.location.pathname).toBe('/ajustes');
  });

  it('says nothing of older notices', async () => {
    const { db } = await setup(mail({ unread_total: 3, unread_recent: false }));
    await waitFor(() => expect(db.names()).toContain('fin_mail_status'));
    expect(screen.queryByText(UNREAD, { exact: false })).not.toBeInTheDocument();
  });

  it('says nothing when the status cannot be loaded', async () => {
    const db = createFakeDb(seed(mail({ late: true })));
    db.fail('fin_mail_status');
    render(<App config={config} client={createFakeAuth(session, db).client} />);
    await screen.findByRole('navigation');
    await act(async () => {});
    expect(notice()).toBeUndefined();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
