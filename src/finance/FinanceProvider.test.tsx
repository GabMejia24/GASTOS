import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useState } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/auth/AuthProvider';
import { createSafeStorage, createSessionGuard } from '@/auth/sessionGuard';
import { AmountField, DayField, ErrorText, SaveButton } from '@/finance/fields';
import { FinanceProvider, useFinance } from '@/finance/FinanceProvider';
import { errorMessage } from '@/finance/messages';
import { useSave } from '@/finance/useSave';
import { Shell } from '@/shell/Shell';
import { createFakeAuth, session } from '@/test/fakeAuth';
import { createFakeDb } from '@/test/fakeDb';

const SAVE_OFFLINE = 'Necesitas conexión para guardar cambios.';
const MAYBE_SAVED = 'No sabemos si se guardó. Revisa la pantalla antes de repetirlo.';
const NOT_SAVED = 'No se pudo guardar. Inténtalo de nuevo en un momento.';
const LOAD_FAILED = 'No se pudieron cargar tus datos.';
const SAVED_NOT_REFRESHED = 'Guardado, pero no se pudieron actualizar los números.';
const REFRESH_FAILED = 'No se pudieron actualizar tus datos.';
const MONTH_FAILED = 'No se pudo cargar ese mes. Inténtalo de nuevo.';
const READS = ['fin_month_summary', 'fin_categories', 'fin_accounts', 'fin_account_endings', 'fin_account_balances', 'fin_rates', 'fin_rates'];

const seed = () => ({
  categories: [{ id: 'food', name: 'Comida', icon: 'cubiertos' }],
  accounts: [{ id: 'wallet', name: 'Efectivo', kind: 'cash' }],
  spent: { '2027-01-01|food': 100, '2026-12-01|food': 200, '2026-11-01|food': 300 },
});

type Finance = ReturnType<typeof useFinance>;
let finance: Finance;

function Probe() {
  finance = useFinance();
  return (
    <>
      <p>
        {finance.month}: {finance.summary.spent} de {finance.summary.budget}
      </p>
      <p>saldo {finance.balances[0]?.balance ?? 'sin'}</p>
      <BudgetForm />
    </>
  );
}

function BudgetForm() {
  const { month } = useFinance();
  const { busy, error, save } = useSave();
  const [amount, setAmount] = useState('');
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save(
          (api) => api.setBudget('food', month, amount),
          () => setAmount(''),
        );
      }}
    >
      <AmountField label="Presupuesto" currency="DOP" value={amount} onChange={setAmount} />
      <ErrorText>{error}</ErrorText>
      <SaveButton busy={busy}>Guardar</SaveButton>
    </form>
  );
}

function setup({ db = createFakeDb(seed()), signedIn = vi.fn(async () => true), strict = false } = {}) {
  const auth = createFakeAuth(session, db);
  const tree = (
    <AuthProvider client={auth.client} sessions={createSessionGuard(createSafeStorage(), 'gastos-test')}>
      <MemoryRouter>
        <FinanceProvider client={db.client} signedIn={signedIn}>
          <Routes>
            <Route element={<Shell />}>
              <Route path="/" element={<Probe />} />
            </Route>
          </Routes>
        </FinanceProvider>
      </MemoryRouter>
    </AuthProvider>
  );
  const view = render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  return { db, signedIn, auth: auth.auth, user: userEvent.setup(), unmount: view.unmount };
}

const ready = () => screen.findByLabelText('Presupuesto');
const becomeVisible = () => act(async () => void document.dispatchEvent(new Event('visibilitychange')));
/** Seen again long enough after the last read for that to read anew. */
const returnLater = () => {
  vi.setSystemTime(Date.now() + 30_000);
  return becomeVisible();
};
const offline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
const backOnline = () => act(async () => void window.dispatchEvent(new Event('online')));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-20T12:00:00-04:00'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('loading', () => {
  it('shows the current month', async () => {
    const { db } = setup();
    expect(screen.getByRole('status')).toHaveTextContent('Cargando');
    await ready();
    expect(screen.getByText('2027-01-01: 100 de 0')).toBeInTheDocument();
    expect(db.names()).toEqual(READS);
    expect(finance.status).toBe('ready');
    expect(finance.stale).toBe(false);
    expect(finance.accounts).toEqual([
      expect.objectContaining({ id: 'wallet', kind: 'cash', endings: [], hasUsdLine: false, limitDop: null, archived: false }),
    ]);
    expect(finance.categories).toEqual([{ id: 'food', name: 'Comida', icon: 'cubiertos', role: null, archived: false }]);
  });

  it('knows the first month with a rate, and the first one after the month on screen', async () => {
    setup({ db: createFakeDb({ ...seed(), rates: { '2026-10-01': 58, '2027-01-01': 60, '2027-04-01': 61, '2027-06-01': 62 } }) });
    await ready();
    expect(finance.firstRateMonth).toBe('2026-10-01');
    expect(finance.nextRateMonth).toBe('2027-04-01');
  });

  it('writes nothing for an account without categories, which ends ready and empty', async () => {
    const { db } = setup({ db: createFakeDb() });
    await ready();
    // Only reads: the first categories are the user's choice.
    expect(db.names()).toEqual(READS);
    expect(finance.status).toBe('ready');
    expect(finance.categories).toEqual([]);
  });

  it('works when React mounts the effects twice', async () => {
    setup({ strict: true });
    await ready();
    expect(screen.getByText('2027-01-01: 100 de 0')).toBeInTheDocument();
  });

  it('offers to retry when loading fails', async () => {
    const db = createFakeDb(seed());
    db.fail('fin_month_summary');
    const { user } = setup({ db });
    expect(await screen.findByRole('alert')).toHaveTextContent(LOAD_FAILED);
    await user.click(screen.getByRole('button', { name: 'Volver a intentar' }));
    await ready();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each(READS)('does not show half the data when %s fails', async (name) => {
    const db = createFakeDb(seed());
    db.fail(name, { code: '42501', message: 'permission denied' });
    setup({ db });
    expect(await screen.findByRole('alert')).toHaveTextContent(LOAD_FAILED);
  });

  it('sends nothing as another account', async () => {
    const { db } = setup({ signedIn: vi.fn(async () => false) });
    expect(await screen.findByRole('alert')).toHaveTextContent(LOAD_FAILED);
    expect(db.calls).toEqual([]);
  });

  it('sends nothing once it is gone', async () => {
    let answer!: (ok: boolean) => void;
    const signedIn = vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve)));
    const { db, unmount } = setup({ signedIn });
    await waitFor(() => expect(signedIn).toHaveBeenCalled());
    unmount();
    await act(async () => answer(true));
    expect(db.calls).toEqual([]);
  });
});

describe('saving', () => {
  it('shows the new numbers after a change', async () => {
    const { db, user } = setup();
    await user.type(await ready(), '500');
    const before = db.calls.length;
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText('2027-01-01: 100 de 500')).toBeInTheDocument();
    expect(db.names(before)).toEqual(['fin_set_budget', ...READS]);
    expect(screen.getByLabelText('Presupuesto')).toHaveValue('');

    await act(() => finance.run((api) => api.setBalance('wallet', 'DOP', '75.00')));
    expect(screen.getByText('saldo 75')).toBeInTheDocument();
  });

  it('sends one request for two taps on save', async () => {
    const db = createFakeDb(seed());
    const { user } = setup({ db });
    await user.type(await ready(), '500');
    const held = db.hold('fin_set_budget');
    await user.dblClick(screen.getByRole('button', { name: 'Guardar' }));
    expect(screen.getByRole('button', { name: 'Guardando' })).toBeDisabled();
    await act(async () => held.stop());
    expect(db.names().filter((name) => name === 'fin_set_budget')).toHaveLength(1);
  });

  it('keeps the form and says so without a connection', async () => {
    const { db, user } = setup();
    await user.type(await ready(), '500');
    const before = db.calls.length;
    offline();
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(screen.getByRole('alert')).toHaveTextContent(SAVE_OFFLINE);
    expect(screen.getByLabelText('Presupuesto')).toHaveValue('500');
    expect(db.names(before)).toEqual([]);
  });

  it('keeps the form when the request fails on the way, without sending it again', async () => {
    const { db, user } = setup();
    await user.type(await ready(), '500');
    db.fail('fin_set_budget');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(MAYBE_SAVED);
    expect(screen.getByLabelText('Presupuesto')).toHaveValue('500');
    expect(db.names().filter((name) => name === 'fin_set_budget')).toHaveLength(1);
  });

  it.each([
    ['the connection drops', { code: '', message: 'TypeError: Failed to fetch' }],
    ['a gateway answers', { code: '', message: '<html>502 Bad Gateway</html>' }],
    ['the API, not the database, complains', { code: 'PGRST301', message: 'JWT expired' }],
  ])('shows what was saved, and does not call it failed, when %s after saving', async (_, error) => {
    const { db, user } = setup();
    await user.type(await ready(), '500');
    db.lose('fin_set_budget', error);
    const before = db.calls.length;
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(MAYBE_SAVED);
    expect(screen.getByText('2027-01-01: 100 de 500')).toBeInTheDocument();
    expect(db.names(before)).toEqual(['fin_set_budget', ...READS]);
  });

  it.each([
    ['a known refusal', 'not_found', 'Eso ya no está. Revisa la pantalla e inténtalo otra vez.'],
    ['another refusal', 'numeric field overflow', NOT_SAVED],
  ])('keeps the message of %s when the network drops before reading again', async (_, message, text) => {
    const db = createFakeDb(seed());
    const { user } = setup({ db });
    await user.type(await ready(), '500');
    db.fail('fin_set_budget', { code: '22003', message });
    const held = db.hold('fin_set_budget');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(held.waiting()).toBe(1));
    offline();
    await act(async () => held.stop());
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('does not send a change as another account', async () => {
    const { db, user, signedIn } = setup();
    await user.type(await ready(), '500');
    const before = db.calls.length;
    signedIn.mockResolvedValue(false);
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(SAVE_OFFLINE);
    expect(db.names(before)).toEqual([]);
  });

  it('reads again after a refusal, and says why', async () => {
    const { db } = setup();
    await ready();
    db.fail('fin_set_budget', { code: 'P0001', message: 'not_found' });
    const before = db.calls.length;
    let result: unknown;
    await act(async () => {
      result = await finance.run((api) => api.setBudget('food', finance.month, '1'));
    });
    expect(result).toEqual({ ok: false, message: 'Eso ya no está. Revisa la pantalla e inténtalo otra vez.' });
    expect(db.names(before)).toEqual(['fin_set_budget', ...READS]);
  });

  it('says it saved when only reading the numbers again fails', async () => {
    const { db, user } = setup();
    await user.type(await ready(), '500');
    db.fail('fin_account_balances');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(SAVED_NOT_REFRESHED);
    // Saved: the form is done, and nothing invites sending it again.
    expect(screen.getByLabelText('Presupuesto')).toHaveValue('');
    expect(finance.stale).toBe(true);
    expect(screen.getByText('2027-01-01: 100 de 0')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(await screen.findByText('2027-01-01: 100 de 500')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(finance.stale).toBe(false);
  });

  it('still says it saved when a later read is the one that fails', async () => {
    const db = createFakeDb(seed());
    setup({ db });
    await ready();
    const held = db.hold('fin_month_summary');
    let saved!: Promise<unknown>;
    act(() => void (saved = finance.run((api) => api.setBudget('food', finance.month, '500'))));
    await waitFor(() => expect(held.waiting()).toBe(1));
    db.fail('fin_month_summary');
    await returnLater();
    await act(async () => held.stop());
    expect(await saved).toEqual({ ok: true });
    expect(screen.getByRole('alert')).toHaveTextContent(SAVED_NOT_REFRESHED);
  });
});

describe('changing the month', () => {
  it('changes the month and its numbers together', async () => {
    const db = createFakeDb(seed());
    setup({ db });
    await ready();
    const held = db.hold('fin_month_summary');
    let result!: Promise<unknown>;
    act(() => void (result = finance.setMonth('2026-12-01')));
    await waitFor(() => expect(held.waiting()).toBe(1));
    expect(screen.getByText('2027-01-01: 100 de 0')).toBeInTheDocument();
    await act(async () => held.stop());
    expect(screen.getByText('2026-12-01: 200 de 0')).toBeInTheDocument();
    expect(await result).toEqual({ ok: true });
  });

  it('ignores the answer of a month that is no longer on screen', async () => {
    const db = createFakeDb(seed());
    setup({ db });
    await ready();
    const held = db.hold('fin_month_summary');
    let first!: Promise<unknown>;
    act(() => void (first = finance.setMonth('2026-12-01')));
    act(() => void finance.setMonth('2026-11-01'));
    await waitFor(() => expect(held.waiting()).toBe(2));
    await act(async () => held.release(1));
    expect(screen.getByText('2026-11-01: 300 de 0')).toBeInTheDocument();
    await act(async () => held.release(0));
    expect(screen.getByText('2026-11-01: 300 de 0')).toBeInTheDocument();
    expect(await first).toEqual({ ok: true });
  });

  it('keeps the month on screen when the new one cannot be read', async () => {
    const { db } = setup();
    await ready();
    db.fail('fin_month_summary');
    let result: unknown;
    await act(async () => {
      result = await finance.setMonth('2026-12-01');
    });
    expect(result).toEqual({ ok: false, message: MONTH_FAILED });
    expect(screen.getByText('2027-01-01: 100 de 0')).toBeInTheDocument();
    expect(finance.stale).toBe(false);
    // And a later refresh reads the month on screen, not the one that failed.
    await becomeVisible();
    expect(screen.getByText('2027-01-01: 100 de 0')).toBeInTheDocument();
  });

  it('is not lost to a refresh or a save that happens meanwhile', async () => {
    const db = createFakeDb(seed());
    setup({ db });
    await ready();
    const held = db.hold('fin_month_summary');
    act(() => void finance.setMonth('2026-12-01'));
    await returnLater();
    act(() => void finance.run((api) => api.setRate('2027-01-01', '60')));
    await waitFor(() => expect(held.waiting()).toBe(3));
    await act(async () => held.stop());
    expect(screen.getByText('2026-12-01: 200 de 0')).toBeInTheDocument();
  });
});

describe('coming back to the app', () => {
  it('reads again', async () => {
    const { db } = setup();
    await ready();
    const before = db.calls.length;
    await returnLater();
    expect(db.names(before)).toEqual(READS);
  });

  it('does nothing while hidden', async () => {
    const { db } = setup();
    await ready();
    const before = db.calls.length;
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await returnLater();
    expect(db.names(before)).toEqual([]);
  });

  it('keeps the data and says so when it cannot read', async () => {
    const { db, user } = setup();
    await ready();
    db.fail('fin_categories');
    await returnLater();
    expect(screen.getByRole('alert')).toHaveTextContent(REFRESH_FAILED);
    expect(screen.getByText('2027-01-01: 100 de 0')).toBeInTheDocument();
    expect(finance.stale).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('moves to the new month if the current one was on screen', async () => {
    setup();
    await ready();
    vi.setSystemTime(new Date('2027-02-01T08:00:00-04:00'));
    await becomeVisible();
    expect(screen.getByText('2027-02-01: 0 de 0')).toBeInTheDocument();
  });

  it('stays on a month that was chosen', async () => {
    setup();
    await ready();
    await act(() => finance.setMonth('2026-12-01'));
    vi.setSystemTime(new Date('2027-02-01T08:00:00-04:00'));
    await becomeVisible();
    expect(screen.getByText('2026-12-01: 200 de 0')).toBeInTheDocument();
  });
});

describe('the day changing while the app stays in sight', () => {
  const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  /** A second before February in Santo Domingo, with timers that can be moved on. */
  async function lastSecond(options?: Parameters<typeof setup>[0]) {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2027-01-31T23:59:00-04:00'));
    const view = setup(options);
    await ready();
    return { ...view, before: view.db.calls.length };
  }

  it('reads again at midnight and moves to the new month, and keeps doing so', async () => {
    const { db, before } = await lastSecond();
    await tick(30_000);
    expect(db.names(before)).toEqual([]);
    await tick(31_000);
    expect(db.names(before)).toEqual(READS);
    expect(screen.getByText('2027-02-01: 0 de 0')).toBeInTheDocument();
    await tick(86_400_000);
    expect(db.names(before)).toEqual([...READS, ...READS]);
  });

  it('works when React mounts the effects twice', async () => {
    const { db, before } = await lastSecond({ strict: true });
    await tick(61_000);
    expect(db.names(before)).toEqual(READS);
  });

  it('stays on a month that was chosen', async () => {
    await lastSecond();
    await act(() => finance.setMonth('2026-12-01'));
    await tick(61_000);
    expect(screen.getByText('2026-12-01: 200 de 0')).toBeInTheDocument();
  });

  it('leaves a hidden app for when it is seen again', async () => {
    const { db, before } = await lastSecond();
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await tick(61_000);
    expect(db.names(before)).toEqual([]);
    hidden.mockRestore();
    await becomeVisible();
    expect(db.names(before)).toEqual(READS);
  });

  // A device that slept: the clock moved on and the timer has not fired.
  it.each([
    ['the window gets the focus', () => window.dispatchEvent(new Event('focus'))],
    ['the screen is touched', () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))],
    ['a key is pressed', () => document.body.dispatchEvent(new Event('keydown', { bubbles: true }))],
  ])('notices a day that passed during sleep when %s', async (how, wake) => {
    const { db, before } = await lastSecond();
    // Long enough since the first read, and still the same day.
    await tick(31_000);
    await act(async () => void wake());
    // Only a focus is also a return to the app, which reads by itself.
    const returns = how === 'the window gets the focus' ? READS.length : 0;
    expect(db.calls.length - before).toBe(returns);
    vi.setSystemTime(new Date('2027-02-03T09:00:00-04:00'));
    await act(async () => void wake());
    expect(db.names(before + returns)).toEqual(READS);
    await act(async () => void wake());
    expect(db.names(before + returns)).toEqual(READS);
  });

  it('has no timer left once the screens are gone', async () => {
    const { unmount, signedIn } = await lastSecond();
    unmount();
    signedIn.mockClear();
    await tick(61_000);
    expect(signedIn).not.toHaveBeenCalled();
  });
});

describe('coming back to the app', () => {
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
  const ways: [string, () => Promise<void>][] = [
    ['it is seen again', becomeVisible],
    ['the window gets the focus', () => act(async () => void window.dispatchEvent(new Event('focus')))],
    ['the connection returns', backOnline],
  ];

  it.each(ways)('reads again when %s', async (_, comes) => {
    const { db } = setup();
    await ready();
    const before = db.calls.length;
    later(30_000);
    await comes();
    expect(db.names(before)).toEqual(READS);
  });

  it.each(ways)('counts the first load: nothing is read at once when %s', async (_, comes) => {
    const { db } = setup();
    await ready();
    const before = db.calls.length;
    later(29_000);
    await comes();
    expect(db.names(before)).toEqual([]);
  });

  it('counts the read of a month too', async () => {
    const { db } = setup();
    await ready();
    later(30_000);
    await act(() => finance.setMonth('2026-12-01'));
    const before = db.calls.length;
    await becomeVisible();
    expect(db.names(before)).toEqual([]);
  });

  it('reads at most once every 30 seconds', async () => {
    const { db } = setup();
    await ready();
    const before = db.calls.length;
    later(30_000);
    for (const [, comes] of ways) await comes();
    later(29_000);
    await becomeVisible();
    expect(db.names(before)).toEqual(READS);
    later(1_000);
    await becomeVisible();
    expect(db.names(before)).toEqual([...READS, ...READS]);
  });

  it('does not take the focus moving inside the app for a return', async () => {
    const { db } = setup();
    const field = await ready();
    const before = db.calls.length;
    await act(async () => field.focus());
    expect(db.names(before)).toEqual([]);
  });

  it('keeps what is on screen and what was typed while it reads', async () => {
    const { db, user } = setup();
    await user.type(await ready(), '12');
    later(30_000);
    const held = db.hold('fin_month_summary');
    await becomeVisible();
    expect(screen.getByText('2027-01-01: 100 de 0')).toBeInTheDocument();
    expect(screen.getByLabelText('Presupuesto')).toHaveValue('12');
    await act(async () => held.stop());
    expect(screen.getByLabelText('Presupuesto')).toHaveValue('12');
  });
});

describe('the connection coming back', () => {
  it('loads after a first load that failed', async () => {
    const db = createFakeDb(seed());
    db.fail('fin_month_summary');
    setup({ db });
    await screen.findByRole('alert');
    await backOnline();
    await ready();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reads again when what is on screen is old', async () => {
    const { db } = setup();
    await ready();
    db.fail('fin_categories');
    await returnLater();
    expect(screen.getByRole('alert')).toHaveTextContent(REFRESH_FAILED);
    await backOnline();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });


  it('is not heard once the screens are gone', async () => {
    const db = createFakeDb(seed());
    db.fail('fin_month_summary');
    const { unmount, signedIn } = setup({ db });
    await screen.findByRole('alert');
    unmount();
    signedIn.mockClear();
    await backOnline();
    expect(signedIn).not.toHaveBeenCalled();
  });
});

describe('leaving when nothing loads', () => {
  it('signs out of this device from the failed screen', async () => {
    const db = createFakeDb(seed());
    db.fail('fin_month_summary');
    const { user, auth } = setup({ db });
    await screen.findByRole('alert');
    const [retry, leave] = screen.getAllByRole('button');
    expect(retry).toHaveTextContent('Volver a intentar');
    expect(leave).toHaveTextContent('Salir de la sesión');
    expect(leave).toHaveClass('secondary');
    await user.click(leave!);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });
});

describe('messages', () => {
  it.each([
    ['not_found', 'Eso ya no está. Revisa la pantalla e inténtalo otra vez.'],
    ['category_archived', 'Esta categoría está archivada. Recupérala para usarla.'],
    ['ending_taken', 'Otra cuenta de ese banco ya usa esa terminación.'],
    ['category_required', 'Esta categoría no se puede archivar: ahí van los préstamos.'],
    ['kind_fixed', 'El tipo de cuenta no se puede cambiar. Archívala y crea otra.'],
    ['no_usd_line', 'Esta tarjeta no tiene línea en dólares.'],
    ['invalid_month', 'No se pudo guardar. Inténtalo de nuevo en un momento.'],
    ['constructor', 'No se pudo guardar. Inténtalo de nuevo en un momento.'],
  ])('explains %s', (message, text) => expect(errorMessage({ code: 'P0001', message })).toBe(text));

  it('trusts a refusal of the database, and nothing else, to mean it did not save', () => {
    expect(errorMessage({ code: '57014', message: 'canceling statement due to statement timeout' })).toBe(NOT_SAVED);
    expect(errorMessage({ code: '', message: 'ending_taken' })).toBe('Otra cuenta de ese banco ya usa esa terminación.');
    expect(errorMessage({ code: '', message: 'Failed to fetch' })).toBe(MAYBE_SAVED);
    expect(errorMessage(new Error('boom'))).toBe(MAYBE_SAVED);
    expect(errorMessage(undefined)).toBe(MAYBE_SAVED);
  });

  it('knows a repeated category name from other repeats', () => {
    const repeated = (index: string) => ({ code: '23505', message: `duplicate key value violates unique constraint "${index}"` });
    expect(errorMessage(repeated('fin_categories_user_id_lower_idx'))).toBe('Ya tienes una categoría con ese nombre.');
    expect(errorMessage(repeated('fin_account_endings_pkey'))).toBe(
      'No se pudo guardar. Inténtalo de nuevo en un momento.',
    );
  });
});

describe('fields', () => {
  it('asks for an amount with the decimal keyboard, naming the currency', () => {
    render(<AmountField label="Límite" currency="USD" value="" onChange={() => {}} />);
    const input = screen.getByLabelText('Límite');
    expect(input).toHaveAttribute('inputmode', 'decimal');
    expect(input).toHaveAccessibleDescription('US$');
  });

  it('offers no day or one of the 31', async () => {
    const onChange = vi.fn();
    render(<DayField label="Día de corte" value="" onChange={onChange} />);
    const select = screen.getByLabelText('Día de corte');
    expect([...select.querySelectorAll('option')].map((o) => o.value)).toEqual([
      '',
      ...Array.from({ length: 31 }, (_, i) => String(i + 1)),
    ]);
    await userEvent.setup().selectOptions(select, '31');
    expect(onChange).toHaveBeenCalledWith('31');
  });
});
