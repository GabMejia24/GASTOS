import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { AMOUNT_PROBLEM } from '@/finance/money';
import { createFakeAuth, session } from '@/test/fakeAuth';
import { createFakeDb, type Seed } from '@/test/fakeDb';

const config = { ok: true, url: 'https://example.supabase.co', key: 'test-key' } as const;

const ACCOUNTS = [
  {
    id: 'card',
    name: 'Tarjeta Uno',
    bank: 'Banco Uno',
    kind: 'credit',
    has_usd_line: true,
    limit_dop: 50000,
    limit_usd: 1000,
    closing_day: 15,
    payment_day: 5,
    note: 'nota guardada',
  },
  { id: 'debit', name: 'Cuenta Uno', bank: 'Banco Uno', kind: 'debit' },
  { id: 'old', name: 'Vieja', kind: 'savings', archived_at: '2027-01-02T00:00:00Z' },
];
const ENDINGS = [{ account_id: 'card', ending: '0042' }];
const CHANGED = 'Esta cuenta cambió mientras la editabas. Ciérrala y ábrela de nuevo.';
const OFF_NOTE = 'El saldo en pesos puede cambiar. Revísalo después de guardar.';
const ON_NOTE = 'Las compras en dólares dejarán de contar en el saldo en pesos. Anota después el saldo en dólares.';
const balance = (account_id: string, currency: string, amount: number, missing_rate = false) => ({
  account_id,
  currency,
  balance: amount,
  noted_at: '2027-01-05T12:00:00+00:00',
  missing_rate,
});

const seed = (more: Seed = {}): Seed => ({
  categories: [{ id: 'food', name: 'Comida', icon: 'cubiertos' }],
  accounts: ACCOUNTS,
  endings: ENDINGS,
  balances: [balance('card', 'DOP', 1250), balance('card', 'USD', 20)],
  ...more,
});

async function setup(more?: Seed) {
  const db = createFakeDb(seed(more));
  const auth = createFakeAuth(session, db);
  render(<App config={config} client={auth.client} />);
  await screen.findByRole('navigation');
  return { db, user: userEvent.setup() };
}

type User = ReturnType<typeof userEvent.setup>;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const dialog = () => screen.queryByRole('dialog');
const field = (label: string) => screen.getByLabelText(label);
const account = (name: string) => screen.getByRole('heading', { level: 3, name }).closest('li')!;
const group = (name: string) => screen.getByRole('list', { name });
const sent = (db: ReturnType<typeof createFakeDb>, name: string) => db.calls.filter((c) => c.name === name);
const saved = (db: ReturnType<typeof createFakeDb>) => sent(db, 'fin_save_account');
const closed = () => waitFor(() => expect(dialog()).not.toBeInTheDocument());

/** A change from elsewhere, such as another device, and the app reading again. */
async function elsewhere(db: ReturnType<typeof createFakeDb>, name: string, args: Record<string, unknown>) {
  await act(async () => {
    await db.client.rpc(name, args);
    // Far enough from the last read for coming back to read again.
    vi.setSystemTime(Date.now() + 30_000);
    document.dispatchEvent(new Event('visibilitychange'));
  });
}
const cardArgs = {
  p_id: 'card',
  p_name: 'Tarjeta Uno',
  p_bank: 'Banco Uno',
  p_kind: 'credit',
  p_endings: ['0042'],
  p_has_usd_line: true,
  p_limit_dop: '50000.00',
  p_limit_usd: '1000.00',
  p_closing_day: 15,
  p_payment_day: 5,
  p_note: 'nota guardada',
};

async function type(user: User, label: string, value: string) {
  await user.clear(field(label));
  if (value) await user.type(field(label), value);
}

beforeEach(() => {
  window.history.replaceState(null, '', '/cuentas');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-20T12:00:00-04:00'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the list', () => {
  it('groups cards, accounts and archived ones', async () => {
    await setup();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Tarjetas',
      'Cuentas',
      'Archivadas',
    ]);
    expect(within(group('Tarjetas')).getByRole('heading', { name: 'Tarjeta Uno' })).toBeInTheDocument();
    expect(within(group('Cuentas')).getByRole('heading', { name: 'Cuenta Uno' })).toBeInTheDocument();
    expect(within(group('Archivadas')).getByRole('heading', { name: 'Vieja' })).toBeInTheDocument();
  });

  it('leaves out the groups with nothing', async () => {
    await setup({ accounts: [ACCOUNTS[1]!], endings: [], balances: [] });
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Cuentas']);
  });

  it('invites to add the first account', async () => {
    const { user } = await setup({ accounts: [], endings: [], balances: [] });
    expect(screen.getByText('Anota tus tarjetas y cuentas para ver sus saldos.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument();
    await user.click(button('Añadir cuenta'));
    expect(screen.getByRole('dialog', { name: 'Nueva cuenta' })).toBeInTheDocument();
  });

  it('shows an ending with its leading zeros', async () => {
    await setup();
    expect(account('Tarjeta Uno')).toHaveTextContent('···0042');
  });

  it('shows the bank, the balances, the limits used and the days of a card', async () => {
    await setup();
    const card = account('Tarjeta Uno');
    expect(card).toHaveTextContent('Banco Uno');
    expect(card).toHaveTextContent('Lo que debes en pesos');
    expect(card).toHaveTextContent('RD$ 1,250.00');
    expect(card).toHaveTextContent('Lo que debes en dólares');
    expect(card).toHaveTextContent('US$ 20.00');
    expect(card).toHaveTextContent('RD$ 1,250.00 de RD$ 50,000.00');
    expect(card).toHaveTextContent('US$ 20.00 de US$ 1,000.00');
    expect(card).toHaveTextContent('Corte: día 15 · Pago: día 5');
  });

  it('says only the limit while there is no balance', async () => {
    await setup({ balances: [] });
    expect(account('Tarjeta Uno')).toHaveTextContent('Límite: RD$ 50,000.00');
  });

  it('says when a balance was never written', async () => {
    await setup();
    expect(account('Cuenta Uno')).toHaveTextContent('Lo que tienes');
    expect(account('Cuenta Uno')).toHaveTextContent('Sin saldo anotado');
  });

  it('warns of dollars not counted and links to the rate', async () => {
    await setup({ balances: [balance('debit', 'DOP', 10, true)] });
    const card = account('Cuenta Uno');
    expect(card).toHaveTextContent('Hay dólares sin contar.');
    expect(within(card).getByRole('link', { name: 'Escribe la tasa del dólar' })).toHaveAttribute('href', '/ajustes');
    expect(account('Tarjeta Uno')).not.toHaveTextContent('sin contar');
  });
});

describe('the account form', () => {
  it('asks for card details only on cards', async () => {
    const { user } = await setup();
    await user.click(button('Añadir cuenta'));
    expect(screen.queryByLabelText('Día de corte')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Límite en pesos')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Tiene línea en dólares')).not.toBeInTheDocument();
    await user.click(button('Crédito'));
    expect(field('Día de corte')).toBeInTheDocument();
    expect(field('Día de pago')).toBeInTheDocument();
    expect(field('Límite en pesos')).toBeInTheDocument();
    expect(screen.queryByLabelText('Límite en dólares')).not.toBeInTheDocument();
    await user.click(field('Tiene línea en dólares'));
    expect(field('Límite en dólares')).toBeInTheDocument();
  });

  it('adds a card with its details, and nothing of a card to another kind', async () => {
    const { db, user } = await setup();
    await user.click(button('Añadir cuenta'));
    await type(user, 'Nombre', 'Tarjeta Dos');
    await user.click(button('Crédito'));
    await type(user, 'Límite en pesos', '20,000');
    await user.selectOptions(field('Día de corte'), '31');
    await user.click(button('Guardar'));
    await closed();
    expect(saved(db)[0]!.args).toEqual({
      p_id: null,
      p_name: 'Tarjeta Dos',
      p_bank: '',
      p_kind: 'credit',
      p_endings: [],
      p_has_usd_line: false,
      p_limit_dop: '20000.00',
      p_limit_usd: null,
      p_closing_day: 31,
      p_payment_day: null,
      p_note: '',
    });

    // What was typed as a card does not travel once the kind is another.
    await user.click(button('Añadir cuenta'));
    await type(user, 'Nombre', 'Efectivo');
    await user.click(button('Crédito'));
    await type(user, 'Límite en pesos', '5');
    await user.click(button('Efectivo'));
    await user.click(button('Guardar'));
    await closed();
    expect(saved(db)[1]!.args).toMatchObject({ p_kind: 'cash', p_limit_dop: null, p_has_usd_line: false });
  });

  it('takes several endings separated by commas', async () => {
    const { db, user } = await setup();
    await user.click(button('Añadir cuenta'));
    await type(user, 'Nombre', 'Otra');
    await type(user, 'Terminaciones', '0042, 1234');
    await user.click(button('Guardar'));
    await closed();
    expect(saved(db)[0]!.args!.p_endings).toEqual(['0042', '1234']);
    expect(account('Otra')).toHaveTextContent('···0042 · ···1234');
  });

  it.each([
    ['42', 'Cada terminación tiene 4 dígitos.'],
    ['0042, 12345', 'Cada terminación tiene 4 dígitos.'],
    ['0042, 0042', 'Hay una terminación repetida.'],
  ])('refuses an ending that is not four digits or is repeated: %s', async (typed, problem) => {
    const { db, user } = await setup();
    await user.click(button('Añadir cuenta'));
    await type(user, 'Nombre', 'Otra');
    await type(user, 'Terminaciones', typed);
    await user.click(button('Guardar'));
    const endings = field('Terminaciones');
    expect(screen.getByRole('alert')).toHaveTextContent(problem);
    expect(endings).toHaveValue(typed);
    expect(endings).toHaveAttribute('aria-invalid', 'true');
    expect(endings).toHaveAccessibleDescription(problem);
    expect(endings).toHaveFocus();
    expect(saved(db)).toHaveLength(0);
  });

  const NOT_READ = 'Los avisos de este banco no se leen del correo. La app lee los de Popular, Banesco y Santa Cruz.';

  it.each(['Banco Popular', 'popular', 'Banco Santa Cruz', 'SANTACRUZ', 'Banesco'])(
    'says nothing about reading the notices of %j',
    async (bank) => {
      const { user } = await setup();
      await user.click(button('Añadir cuenta'));
      await type(user, 'Banco', bank);
      await type(user, 'Terminaciones', '1234');
      expect(screen.queryByText(NOT_READ)).not.toBeInTheDocument();
    },
  );

  it('says quietly that the notices of another bank are not read, and saves all the same', async () => {
    const { db, user } = await setup();
    await user.click(button('Añadir cuenta'));
    await type(user, 'Nombre', 'Otra');
    await type(user, 'Banco', 'Banco Ejemplo');
    // Without endings no notice could name it anyway.
    expect(screen.queryByText(NOT_READ)).not.toBeInTheDocument();
    await type(user, 'Terminaciones', '1234');
    expect(screen.getByText(NOT_READ)).not.toHaveAttribute('role');
    await user.click(button('Guardar'));
    await closed();
    expect(saved(db)).toHaveLength(1);
  });

  it('asks for a name, and for limits it can read', async () => {
    const { db, user } = await setup();
    await user.click(button('Añadir cuenta'));
    await user.click(button('Guardar'));
    expect(field('Nombre')).toHaveAccessibleDescription('Escribe un nombre.');
    expect(field('Nombre')).toHaveFocus();

    await type(user, 'Nombre', 'Tarjeta Dos');
    await user.click(button('Crédito'));
    await type(user, 'Límite en pesos', '1.234,50');
    await user.click(button('Guardar'));
    expect(field('Límite en pesos')).toHaveAttribute('aria-invalid', 'true');
    expect(field('Límite en pesos')).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent(AMOUNT_PROBLEM);
    expect(field('Nombre')).not.toHaveAttribute('aria-invalid');
    expect(saved(db)).toHaveLength(0);
  });

  it('keeps the kind, and what the form does not show', async () => {
    const { db, user } = await setup();
    await user.click(button('Editar Tarjeta Uno'));
    expect(screen.getByRole('dialog', { name: 'Tarjeta Uno' })).toHaveTextContent('Tipo: Crédito');
    expect(screen.queryByRole('button', { name: 'Débito' })).not.toBeInTheDocument();
    expect(field('Terminaciones')).toHaveValue('0042');
    expect(field('Límite en pesos')).toHaveValue('50,000.00');
    await user.click(button('Guardar'));
    await closed();
    expect(saved(db)[0]!.args).toEqual({
      p_id: 'card',
      p_name: 'Tarjeta Uno',
      p_bank: 'Banco Uno',
      p_kind: 'credit',
      p_endings: ['0042'],
      p_has_usd_line: true,
      p_limit_dop: '50000.00',
      p_limit_usd: '1000.00',
      p_closing_day: 15,
      p_payment_day: 5,
      p_note: 'nota guardada',
    });
  });

  it('warns before removing a dollar line that still has a balance', async () => {
    const { db, user } = await setup();
    await user.click(button('Editar Tarjeta Uno'));
    await user.click(field('Tiene línea en dólares'));
    await user.click(button('Guardar'));
    expect(saved(db)).toHaveLength(0);
    const warning = screen.getByRole('alert');
    expect(warning).toHaveTextContent(
      'El saldo en dólares es US$ 20.00. Sin la línea dejará de mostrarse. El saldo en pesos puede cambiar, ' +
        'porque incluirá las compras en dólares hechas desde que lo anotaste. Revísalo después.',
    );
    expect(screen.queryByText(OFF_NOTE)).not.toBeInTheDocument();
    expect(warning).toHaveFocus();
    // Another tap or Enter where "Guardar" was does not confirm.
    expect(screen.queryByRole('button', { name: 'Guardar' })).not.toBeInTheDocument();
    await user.type(field('Nombre'), '{Enter}');
    expect(saved(db)).toHaveLength(0);

    await user.click(button('Conservar la línea'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(field('Tiene línea en dólares')).toBeChecked();

    await user.click(field('Tiene línea en dólares'));
    await user.click(button('Guardar'));
    await user.click(button('Quitar la línea y guardar'));
    await closed();
    expect(saved(db)[0]!.args).toMatchObject({ p_has_usd_line: false, p_limit_usd: null });
  });

  it('says what changing the dollar line of a card does to the peso balance', async () => {
    const { user } = await setup({ balances: [] });
    await user.click(button('Editar Tarjeta Uno'));
    expect(screen.queryByText(OFF_NOTE)).not.toBeInTheDocument();
    await user.click(field('Tiene línea en dólares'));
    expect(screen.getByText(OFF_NOTE)).toHaveClass('muted');
    await user.click(field('Tiene línea en dólares'));
    expect(screen.queryByText(OFF_NOTE)).not.toBeInTheDocument();
  });

  it('says what adding a dollar line does', async () => {
    const { user } = await setup({
      accounts: [{ ...ACCOUNTS[0]!, has_usd_line: false, limit_usd: null }],
      balances: [],
    });
    await user.click(button('Editar Tarjeta Uno'));
    expect(screen.queryByText(ON_NOTE)).not.toBeInTheDocument();
    await user.click(field('Tiene línea en dólares'));
    expect(screen.getByText(ON_NOTE)).toHaveClass('muted');
  });

  it('says nothing of the peso balance for a new card', async () => {
    const { user } = await setup();
    await user.click(button('Añadir cuenta'));
    await user.click(button('Crédito'));
    await user.click(field('Tiene línea en dólares'));
    expect(screen.queryByText(ON_NOTE)).not.toBeInTheDocument();
  });

  it('does not save over an account that changed while it was edited', async () => {
    const { db, user } = await setup();
    await user.click(button('Editar Tarjeta Uno'));
    await type(user, 'Banco', 'Banco Dos');
    await elsewhere(db, 'fin_save_account', { ...cardArgs, p_has_usd_line: false, p_limit_usd: null });
    await user.click(button('Guardar'));
    expect(screen.getByRole('alert')).toHaveTextContent(CHANGED);
    expect(saved(db)).toHaveLength(1);
    expect(field('Banco')).toHaveValue('Banco Dos');
  });

  it('does not confirm over an account that changed either', async () => {
    const { db, user } = await setup();
    await user.click(button('Editar Tarjeta Uno'));
    await user.click(field('Tiene línea en dólares'));
    await user.click(button('Guardar'));
    await elsewhere(db, 'fin_save_account', { ...cardArgs, p_name: 'Otro nombre' });
    await user.click(button('Quitar la línea y guardar'));
    expect(screen.getByRole('alert')).toHaveTextContent(CHANGED);
    expect(saved(db)).toHaveLength(1);
  });

  it('asks with the dollar balance of now', async () => {
    const { db, user } = await setup({ balances: [balance('card', 'USD', 0)] });
    await user.click(button('Editar Tarjeta Uno'));
    await elsewhere(db, 'fin_set_balance', { p_account: 'card', p_currency: 'USD', p_amount: '7.00' });
    await user.click(field('Tiene línea en dólares'));
    await user.click(button('Guardar'));
    expect(screen.getByRole('alert')).toHaveTextContent('US$ 7.00');
    expect(saved(db)).toHaveLength(0);
  });

  it('clears an old field problem when confirming', async () => {
    const { db, user } = await setup();
    await user.click(button('Editar Tarjeta Uno'));
    await user.click(field('Tiene línea en dólares'));
    await user.click(button('Guardar'));
    await user.clear(field('Nombre'));
    await user.click(button('Quitar la línea y guardar'));
    expect(field('Nombre')).toHaveAttribute('aria-invalid', 'true');
    await type(user, 'Nombre', 'Tarjeta Uno');
    db.fail('fin_save_account');
    await user.click(button('Quitar la línea y guardar'));
    await screen.findByText(/No sabemos si se guardó/);
    expect(field('Nombre')).not.toHaveAttribute('aria-invalid');
  });

  it('does not archive or restore over unsaved edits', async () => {
    const { db, user } = await setup();
    await user.click(button('Editar Cuenta Uno'));
    await type(user, 'Banco', 'Banco Dos');
    expect(button('Archivar cuenta')).toBeDisabled();
    expect(button('Archivar cuenta')).toHaveAccessibleDescription('Guarda o descarta los cambios antes de archivar.');
    await type(user, 'Banco', 'Banco Uno');
    expect(button('Archivar cuenta')).toBeEnabled();
    expect(screen.queryByText(/Guarda o descarta/)).not.toBeInTheDocument();
    await user.click(button('Cerrar'));

    await user.click(button('Editar Vieja'));
    await type(user, 'Nombre', 'Antigua');
    expect(button('Recuperar cuenta')).toBeDisabled();
    expect(screen.getByText('Guarda o descarta los cambios antes de recuperar.')).toBeInTheDocument();
    expect(sent(db, 'fin_archive_account')).toHaveLength(0);
  });

  it('says on creation that the kind is for good', async () => {
    const { user } = await setup();
    await user.click(button('Añadir cuenta'));
    expect(screen.getByText('Después no se puede cambiar.')).toBeInTheDocument();
    await user.click(button('Cerrar'));
    await user.click(button('Editar Cuenta Uno'));
    expect(screen.queryByText('Después no se puede cambiar.')).not.toBeInTheDocument();
  });

  it('removes a dollar line without asking when its balance is zero', async () => {
    const { db, user } = await setup({ balances: [balance('card', 'USD', 0)] });
    await user.click(button('Editar Tarjeta Uno'));
    await user.click(field('Tiene línea en dólares'));
    await user.click(button('Guardar'));
    await closed();
    expect(saved(db)).toHaveLength(1);
  });

  it('keeps what was typed when saving fails', async () => {
    const { db, user } = await setup();
    await user.click(button('Añadir cuenta'));
    await type(user, 'Nombre', 'Otra');
    await type(user, 'Terminaciones', '1234');
    db.fail('fin_save_account', { code: 'P0001', message: 'ending_taken' });
    await user.click(button('Guardar'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Otra cuenta de ese banco ya usa esa terminación.');
    expect(field('Nombre')).toHaveValue('Otra');
    expect(field('Terminaciones')).toHaveValue('1234');
  });

  it('archives and brings back an account', async () => {
    const { db, user } = await setup();
    await user.click(button('Editar Cuenta Uno'));
    await user.click(button('Archivar cuenta'));
    await closed();
    expect(sent(db, 'fin_archive_account')[0]!.args).toEqual({ p_id: 'debit', p_archived: true });
    expect(within(group('Archivadas')).getByRole('heading', { name: 'Cuenta Uno' })).toBeInTheDocument();
    // The button that opened the sheet moved with its account: the heading takes the focus.
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();

    await user.click(button('Editar Cuenta Uno'));
    await user.click(button('Recuperar cuenta'));
    await closed();
    expect(sent(db, 'fin_archive_account')[1]!.args).toEqual({ p_id: 'debit', p_archived: false });
    expect(within(group('Cuentas')).getByRole('heading', { name: 'Cuenta Uno' })).toBeInTheDocument();
  });

  it('cannot be closed while it saves', async () => {
    const { db, user } = await setup();
    await user.click(button('Editar Cuenta Uno'));
    const held = db.hold('fin_archive_account');
    await user.click(button('Archivar cuenta'));
    expect(button('Cerrar')).toBeDisabled();
    held.stop();
    await closed();
  });
});

describe('balances', () => {
  it('corrects a balance, and each currency apart', async () => {
    const { db, user } = await setup();
    await user.click(button('Corregir saldo en dólares de Tarjeta Uno'));
    expect(field('Lo que debes ahora')).toHaveValue('20.00');
    await type(user, 'Lo que debes ahora', '15');
    await user.click(button('Guardar'));
    await closed();
    expect(sent(db, 'fin_set_balance')[0]!.args).toEqual({ p_account: 'card', p_currency: 'USD', p_amount: '15.00' });
    expect(account('Tarjeta Uno')).toHaveTextContent('US$ 15.00');
    expect(account('Tarjeta Uno')).toHaveTextContent('RD$ 1,250.00');
    expect(button('Corregir saldo en dólares de Tarjeta Uno')).toHaveFocus();
  });

  it('explains what a balance means', async () => {
    const { user } = await setup();
    await user.click(button('Corregir saldo en pesos de Tarjeta Uno'));
    expect(field('Lo que debes ahora')).toHaveValue('1,250.00');
    await user.click(button('Cerrar'));
    await user.click(button('Corregir saldo de Cuenta Uno'));
    expect(field('Lo que tienes ahora')).toHaveValue('');
  });

  it('never takes an empty field as zero', async () => {
    const { db, user } = await setup();
    await user.click(button('Corregir saldo de Cuenta Uno'));
    await user.click(button('Guardar'));
    expect(screen.getByRole('alert')).toHaveTextContent(AMOUNT_PROBLEM);
    expect(field('Lo que tienes ahora')).toHaveFocus();
    expect(sent(db, 'fin_set_balance')).toHaveLength(0);
  });

  // The decimal keyboard of a phone has no minus.
  it('takes a negative balance, typed or with the sign button', async () => {
    const { db, user } = await setup();
    await user.click(button('Corregir saldo de Cuenta Uno'));
    await type(user, 'Lo que tienes ahora', '30');
    await user.click(button('Cambiar el signo'));
    expect(field('Lo que tienes ahora')).toHaveValue('−30');
    await user.click(button('Cambiar el signo'));
    expect(field('Lo que tienes ahora')).toHaveValue('30');
    await type(user, 'Lo que tienes ahora', '-45.5');
    await user.click(button('Guardar'));
    await closed();
    expect(sent(db, 'fin_set_balance')[0]!.args).toMatchObject({ p_amount: '-45.50' });
    expect(account('Cuenta Uno')).toHaveTextContent('−RD$ 45.50');
  });

  it('says what a minus means', async () => {
    const { user } = await setup();
    await user.click(button('Corregir saldo de Cuenta Uno'));
    expect(screen.getByText('Con signo menos, es lo que debes.')).toHaveClass('muted');
    await user.click(button('Cerrar'));
    await user.click(button('Corregir saldo en pesos de Tarjeta Uno'));
    expect(screen.getByText('Con signo menos, el banco te debe a ti.')).toHaveClass('muted');
  });

  it('announces the new value when the sign changes', async () => {
    const { user } = await setup();
    await user.click(button('Corregir saldo de Cuenta Uno'));
    await type(user, 'Lo que tienes ahora', '30');
    const announced = within(screen.getByRole('dialog')).getByRole('status');
    expect(announced).toBeEmptyDOMElement();
    await user.click(button('Cambiar el signo'));
    expect(announced).toHaveTextContent('Ahora dice −30');
    await type(user, 'Lo que tienes ahora', '30');
    expect(announced).toBeEmptyDOMElement();
  });

  it.each(['RD$ -5', 'RD$−5', '−RD$ 5', '-5'])('takes the minus out wherever it is: %s', async (typed) => {
    const { user } = await setup();
    await user.click(button('Corregir saldo de Cuenta Uno'));
    await type(user, 'Lo que tienes ahora', typed);
    await user.click(button('Cambiar el signo'));
    expect(field('Lo que tienes ahora')).toHaveValue(typed.replace(/[-−]/, ''));
  });

  it('still refuses "10-5" after the sign button', async () => {
    const { db, user } = await setup();
    await user.click(button('Corregir saldo de Cuenta Uno'));
    await type(user, 'Lo que tienes ahora', '10-5');
    await user.click(button('Cambiar el signo'));
    await user.click(button('Guardar'));
    expect(screen.getByRole('alert')).toHaveTextContent(AMOUNT_PROBLEM);
    expect(sent(db, 'fin_set_balance')).toHaveLength(0);
  });

  it('does not change the sign while saving', async () => {
    const { db, user } = await setup();
    await user.click(button('Corregir saldo de Cuenta Uno'));
    await type(user, 'Lo que tienes ahora', '30');
    const held = db.hold('fin_set_balance');
    await user.click(button('Guardar'));
    expect(button('Cambiar el signo')).toBeDisabled();
    await act(async () => held.stop());
    await closed();
  });
});

describe('a balance that changed elsewhere', () => {
  it('is not written over', async () => {
    const { db, user } = await setup();
    await user.click(button('Corregir saldo de Cuenta Uno'));
    await type(user, 'Lo que tienes ahora', '80');
    await elsewhere(db, 'fin_set_balance', { p_account: 'debit', p_currency: 'DOP', p_amount: '7.00' });
    await user.click(button('Guardar'));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Este saldo cambió mientras lo editabas. Ciérralo y ábrelo de nuevo.',
    );
    expect(field('Lo que tienes ahora')).toHaveValue('80');
    expect(sent(db, 'fin_set_balance')).toHaveLength(1);
  });
});

describe('saving an account or a balance while it is being read', () => {
  it.each([
    ['Editar Cuenta Uno', 'Nombre', 'Esta cuenta cambió', 'fin_save_account'],
    ['Corregir saldo de Cuenta Uno', 'Lo que tienes ahora', 'Este saldo cambió', 'fin_set_balance'],
  ])('waits, then compares: %s', async (opener, label, words, save) => {
    const { db, user } = await setup();
    await user.click(button(opener));
    await type(user, label, '80');
    const change =
      save === 'fin_set_balance'
        ? { p_account: 'debit', p_currency: 'DOP', p_amount: '7.00' }
        : { ...cardArgs, p_id: 'debit', p_name: 'Otra', p_kind: 'debit', p_endings: [] };
    await db.client.rpc(save, change);
    const held = db.hold('fin_accounts');
    await act(async () => {
      vi.setSystemTime(Date.now() + 30_000);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await user.click(button('Guardar'));
    expect(button('Guardando')).toBeDisabled();
    await act(async () => held.stop());
    expect(screen.getByRole('alert')).toHaveTextContent(words);
    expect(sent(db, save)).toHaveLength(1);
  });
});
