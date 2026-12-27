import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { createFakeAuth, session } from '@/test/fakeAuth';
import { createFakeDb, type Seed } from '@/test/fakeDb';

const MONTH_CHANGED = 'Cambió el mes. Revisa lo que cambia ahora y pulsa Guardar otra vez.';
const config = { ok: true, url: 'https://example.supabase.co', key: 'test-key' } as const;

const CATEGORIES = [
  { id: 'food', name: 'Comida', icon: 'cubiertos' },
  { id: 'debts', name: 'Deudas', icon: 'recibo', role: 'debts' },
  { id: 'old', name: 'Antigua', icon: 'no-such-icon', archived_at: '2027-01-02T00:00:00Z' },
];
const seed = (more: Seed = {}): Seed => ({
  categories: CATEGORIES,
  rates: { '2026-10-01': 58, '2027-01-01': 60.5 },
  ...more,
});

async function setup(more?: Seed) {
  const db = createFakeDb(seed(more));
  const auth = createFakeAuth(session, db);
  render(<App config={config} client={auth.client} />);
  await screen.findByRole('navigation');
  return { db, auth, user: userEvent.setup() };
}

type User = ReturnType<typeof userEvent.setup>;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const dialog = () => screen.queryByRole('dialog');
const field = (label: string) => screen.getByLabelText(label);
const group = (name: string) => screen.getByRole('list', { name });
const sent = (db: ReturnType<typeof createFakeDb>, name: string) => db.calls.filter((c) => c.name === name);
const closed = () => waitFor(() => expect(dialog()).not.toBeInTheDocument());
const rateShown = () => screen.getByText(/^Tasa de /).parentElement!;

async function type(user: User, label: string, value: string) {
  await user.clear(field(label));
  if (value) await user.type(field(label), value);
}

async function goBack(user: User, to: string) {
  await user.click(button('Mes anterior'));
  await waitFor(() => expect(screen.getByRole('heading', { name: to })).toBeInTheDocument());
}

async function openRate(user: User) {
  await user.click(button(/^(Cambiar|Escribir) la tasa$/));
}

beforeEach(() => {
  window.history.replaceState(null, '', '/ajustes');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-20T12:00:00-04:00'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('categories', () => {
  it('lists them, the archived ones apart', async () => {
    await setup();
    expect(within(group('Categorías')).getByRole('button', { name: 'Comida' })).toBeInTheDocument();
    expect(within(group('Categorías')).queryByRole('button', { name: 'Antigua' })).not.toBeInTheDocument();
    expect(within(group('Archivadas')).getByRole('button', { name: 'Antigua' })).toBeInTheDocument();
  });

  it('adds, renames and archives a category', async () => {
    const { db, user } = await setup();
    await user.click(button('Añadir categoría'));
    await type(user, 'Nombre', 'Mascotas');
    await user.click(button(/^Icono:/));
    await user.click(button('Hoja'));
    await user.click(button('Guardar'));
    await closed();
    expect(sent(db, 'fin_save_category')[0]!.args).toEqual({ p_id: null, p_name: 'Mascotas', p_icon: 'hoja' });

    await user.click(button('Mascotas'));
    await type(user, 'Nombre', 'Perro');
    await user.click(button('Guardar'));
    await closed();
    expect(sent(db, 'fin_save_category')[1]!.args).toMatchObject({ p_name: 'Perro', p_icon: 'hoja' });

    await user.click(button('Perro'));
    await user.click(button('Archivar categoría'));
    await closed();
    expect(sent(db, 'fin_archive_category')[0]!.args).toMatchObject({ p_archived: true });
    expect(within(group('Archivadas')).getByRole('button', { name: 'Perro' })).toBeInTheDocument();

    await user.click(button('Perro'));
    await user.click(button('Recuperar categoría'));
    await closed();
    expect(within(group('Categorías')).getByRole('button', { name: 'Perro' })).toBeInTheDocument();
  });

  it('keeps an icon it does not know', async () => {
    const { db, user } = await setup();
    await user.click(button('Antigua'));
    await user.click(button('Guardar'));
    await closed();
    expect(sent(db, 'fin_save_category')[0]!.args).toMatchObject({ p_icon: 'no-such-icon' });
  });

  it('does not offer to archive the debts category', async () => {
    const { user } = await setup();
    await user.click(button('Deudas'));
    expect(screen.queryByRole('button', { name: 'Archivar categoría' })).not.toBeInTheDocument();
    expect(screen.getByText('No se puede archivar: aquí van los préstamos.')).toBeInTheDocument();
    expect(field('Nombre')).toHaveValue('Deudas');
  });

  it('asks for a name, and keeps it when saving fails', async () => {
    const { db, user } = await setup();
    await user.click(button('Añadir categoría'));
    await type(user, 'Nombre', '  ');
    await user.click(button('Guardar'));
    expect(field('Nombre')).toHaveAttribute('aria-invalid', 'true');
    expect(field('Nombre')).toHaveAccessibleDescription('Escribe un nombre.');
    expect(field('Nombre')).toHaveFocus();
    expect(sent(db, 'fin_save_category')).toHaveLength(0);

    await type(user, 'Nombre', 'Comida');
    db.fail('fin_save_category', { code: '23505', message: 'duplicate key "fin_categories_name"' });
    await user.click(button('Guardar'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ya tienes una categoría con ese nombre.');
    expect(field('Nombre')).toHaveValue('Comida');
  });

  it('does not save over a category that changed while it was edited', async () => {
    const { db, user } = await setup();
    await user.click(button('Comida'));
    await type(user, 'Nombre', 'Mercado');
    await act(async () => {
      await db.client.rpc('fin_save_category', { p_id: 'food', p_name: 'Cena', p_icon: 'olla' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await user.click(button('Guardar'));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Esta categoría cambió mientras la editabas. Ciérrala y ábrela de nuevo.',
    );
    expect(sent(db, 'fin_save_category')).toHaveLength(1);
    expect(field('Nombre')).toHaveValue('Mercado');
  });

  it('says what archiving and bringing back do to the budget', async () => {
    const { user } = await setup();
    await user.click(button('Comida'));
    expect(screen.getByText('Al archivarla se quita su presupuesto desde enero de 2027.')).toBeInTheDocument();
    await user.click(button('Cerrar'));
    await user.click(button('Antigua'));
    expect(screen.getByText('Al recuperarla tendrás que ponerle presupuesto otra vez.')).toBeInTheDocument();
  });

  it('does not archive or restore over unsaved edits', async () => {
    const { db, user } = await setup();
    await user.click(button('Comida'));
    await type(user, 'Nombre', 'Mercado');
    expect(button('Archivar categoría')).toBeDisabled();
    expect(button('Archivar categoría')).toHaveAccessibleDescription(
      'Guarda o descarta los cambios antes de archivar.',
    );
    await type(user, 'Nombre', 'Comida');
    expect(button('Archivar categoría')).toBeEnabled();
    await user.click(button('Cerrar'));

    await user.click(button('Antigua'));
    await user.click(button(/^Icono:/));
    await user.click(button('Hoja'));
    expect(button('Recuperar categoría')).toBeDisabled();
    expect(screen.getByText('Guarda o descarta los cambios antes de recuperar.')).toBeInTheDocument();
    expect(sent(db, 'fin_archive_category')).toHaveLength(0);
  });

  it('offers to start, not to add, when there is none', async () => {
    const { db, user } = await setup({ categories: [] });
    expect(screen.queryByRole('button', { name: 'Añadir categoría' })).not.toBeInTheDocument();
    await user.click(button('Empezar'));
    expect(db.names()).toContain('fin_start');
  });
});

describe('the dollar rate', () => {
  it('shows the rate in force, with two to four decimals', async () => {
    await setup({ rates: { '2027-01-01': 1060.125 } });
    expect(rateShown()).toHaveTextContent('Tasa de enero de 2027');
    expect(rateShown()).toHaveTextContent('RD$ 1,060.125');
  });

  it('sets the rate of the month chosen', async () => {
    const { db, user } = await setup();
    expect(rateShown()).toHaveTextContent('RD$ 60.50');
    expect(button('Mes siguiente')).toBeDisabled();
    await openRate(user);
    expect(screen.queryByText('Solo cambia este mes.')).not.toBeInTheDocument();
    expect(screen.getByText('Los meses siguientes empiezan con esta tasa.')).toBeInTheDocument();
    expect(field('Pesos por dólar')).toHaveValue('60.50');
    await user.click(button('Cerrar'));

    await goBack(user, 'Diciembre de 2026');
    expect(rateShown()).toHaveTextContent('RD$ 58.00');
    await openRate(user);
    expect(screen.getByRole('dialog', { name: 'Tasa de diciembre de 2026' })).toBeInTheDocument();
    expect(screen.getByText('Solo cambia este mes.')).toBeInTheDocument();
    await type(user, 'Pesos por dólar', '1,059.1234');
    await user.click(button('Guardar'));
    await closed();
    expect(sent(db, 'fin_set_rate')[0]!.args).toEqual({ p_month: '2026-12-01', p_rate: '1059.1234' });
    expect(rateShown()).toHaveTextContent('RD$ 1,059.1234');
  });

  // The database: changing the first rate written also changes what the months before it use.
  it('says so when the months before change too', async () => {
    const { user } = await setup();
    for (const name of ['Diciembre de 2026', 'Noviembre de 2026', 'Octubre de 2026']) await goBack(user, name);
    await openRate(user);
    expect(screen.queryByText('Solo cambia este mes.')).not.toBeInTheDocument();
    expect(screen.getByText('Cambia este mes y los anteriores. Los siguientes no cambian.')).toBeInTheDocument();
  });

  it('says so too when the current month has the first rate', async () => {
    const { user } = await setup({ rates: { '2027-01-01': 60 } });
    await openRate(user);
    expect(screen.getByText('Vale para todos los meses.')).toBeInTheDocument();
  });

  it('says that the first rate is for every month', async () => {
    const { user } = await setup({ rates: {} });
    expect(rateShown()).toHaveTextContent('Sin tasa');
    await openRate(user);
    expect(field('Pesos por dólar')).toHaveValue('');
    expect(screen.getByText('Es la primera tasa: vale para todos los meses.')).toBeInTheDocument();
  });

  it('refuses a rate of zero', async () => {
    const { db, user } = await setup();
    await openRate(user);
    await type(user, 'Pesos por dólar', '0.0000');
    await user.click(button('Guardar'));
    const rate = field('Pesos por dólar');
    expect(screen.getByRole('alert')).toHaveTextContent('La tasa debe ser mayor que cero.');
    expect(rate).toHaveAttribute('aria-invalid', 'true');
    expect(rate).toHaveAccessibleDescription('RD$ La tasa debe ser mayor que cero.');
    expect(rate).toHaveFocus();
    expect(sent(db, 'fin_set_rate')).toHaveLength(0);
  });

  it('saves in the month it was opened in', async () => {
    const { db, user } = await setup();
    await openRate(user);
    vi.setSystemTime(new Date('2027-02-01T08:00:00-04:00'));
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Febrero de 2027' })).toBeInTheDocument());
    // The month is past now, and what a change reaches is another: nothing is sent until it is read.
    await user.click(button('Guardar'));
    expect(screen.getByRole('alert')).toHaveTextContent(MONTH_CHANGED);
    expect(screen.getByText('Solo cambia este mes.')).toBeInTheDocument();
    expect(sent(db, 'fin_set_rate')).toHaveLength(0);
    await user.click(button('Guardar'));
    await closed();
    expect(sent(db, 'fin_set_rate')[0]!.args).toMatchObject({ p_month: '2027-01-01' });
  });

  it('asks again when the month changed although nothing was read since', async () => {
    const { db, user } = await setup();
    await openRate(user);
    vi.setSystemTime(new Date('2027-02-01T00:00:01-04:00'));
    await user.click(button('Guardar'));
    expect(screen.getByRole('alert')).toHaveTextContent(MONTH_CHANGED);
    expect(screen.getByText('Solo cambia este mes.')).toBeInTheDocument();
    expect(sent(db, 'fin_set_rate')).toHaveLength(0);
  });

  it('says up to where it reaches when a later month has its own rate', async () => {
    const { user } = await setup({ rates: { '2026-10-01': 58, '2027-06-01': 61 } });
    await openRate(user);
    expect(screen.getByText('Vale hasta antes de junio de 2027, que conserva su propia tasa.')).toBeInTheDocument();
  });

  it('says what it reaches by the rates there are now', async () => {
    const { db, user } = await setup({ rates: {} });
    await openRate(user);
    await type(user, 'Pesos por dólar', '61');
    await act(async () => {
      await db.client.rpc('fin_set_rate', { p_month: '2026-10-01', p_rate: '58.00' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(screen.getByText('Los meses siguientes empiezan con esta tasa.')).toBeInTheDocument();
    expect(field('Pesos por dólar')).toHaveValue('61');
  });

  it('keeps what was typed when saving fails', async () => {
    const { db, user } = await setup();
    await openRate(user);
    await type(user, 'Pesos por dólar', '61');
    db.fail('fin_set_rate');
    await user.click(button('Guardar'));
    expect(await screen.findByRole('alert')).toHaveTextContent('No sabemos si se guardó.');
    expect(field('Pesos por dólar')).toHaveValue('61');
  });
});

it('signs out', async () => {
  const { auth, user } = await setup();
  await user.click(button('Salir de la sesión'));
  await waitFor(() => expect(auth.auth.signOut).toHaveBeenCalled());
});
