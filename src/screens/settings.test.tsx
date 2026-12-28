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

const plain = (text: string) => text.replace(/\u00a0/g, ' ');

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

const NOT_CONNECTED = 'Sin conectar. Los gastos de tus correos todavía no entran en la app.';
const section = (name: string) => screen.getByRole('region', { name });
const mail = () => section('Correo');
const connected = (more: Record<string, unknown> = {}) => ({
  mail: { connected: true, last_read_at: '2027-01-20T11:55:00-04:00', last_email_at: '2027-01-18T15:45:00-04:00', ...more },
});
const returnToApp = () => act(async () => void document.dispatchEvent(new Event('visibilitychange')));

describe('the mail', () => {
  it('says that it is not connected', async () => {
    await setup();
    expect(await within(mail()).findByText(NOT_CONNECTED)).toBeInTheDocument();
    expect(within(mail()).queryByRole('button', { name: 'Anular clave' })).not.toBeInTheDocument();
  });

  it('says that it waits for the first reading', async () => {
    await setup({ mail: { connected: true } });
    expect(await within(mail()).findByText('Conectado. Esperando la primera lectura.')).toBeInTheDocument();
  });

  it('says when it last read and when a bank last wrote, with the exact dates', async () => {
    await setup(connected());
    expect(await within(mail()).findByText('Última lectura: hace 5 minutos')).toBeInTheDocument();
    expect(within(mail()).getByText('Último aviso de un banco: hace 1 día')).toBeInTheDocument();
    expect(within(mail()).getByText('Miércoles 20 de enero de 2027, 11:55 a. m.', { normalizer: plain })).toBeInTheDocument();
    expect(within(mail()).getByText('Lunes 18 de enero de 2027, 3:45 p. m.', { normalizer: plain })).toBeInTheDocument();
  });

  it('says that no notice has arrived yet', async () => {
    await setup(connected({ last_email_at: null }));
    expect(await within(mail()).findByText('Todavía no ha llegado ningún aviso de un banco.')).toBeInTheDocument();
  });

  it('leaves the rest of Ajustes alone when it cannot be loaded, and tries again', async () => {
    const db = createFakeDb(seed());
    db.fail('fin_mail_status');
    render(<App config={config} client={createFakeAuth(session, db).client} />);
    const user = userEvent.setup();
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar el estado del correo.');
    expect(group('Categorías')).toBeInTheDocument();
    expect(within(mail()).queryByRole('button', { name: 'Crear clave' })).not.toBeInTheDocument();
    await user.click(within(mail()).getByRole('button', { name: 'Volver a intentar' }));
    expect(await within(mail()).findByText(NOT_CONNECTED)).toBeInTheDocument();
  });

  describe('the key', () => {
    const openKey = async (user: User) => user.click(await within(mail()).findByRole('button', { name: 'Crear clave' }));
    const keyField = () => screen.getByRole('textbox', { name: 'Clave' });
    const create = async (user: User) => {
      await openKey(user);
      await user.click(button('Crear la clave'));
      await screen.findByRole('textbox', { name: 'Clave' });
    };

    it('is shown once, and is gone when the sheet closes', async () => {
      const { db, user } = await setup();
      await create(user);
      expect(keyField()).toHaveValue('clave-inventada-1');
      expect(keyField()).toHaveAttribute('readonly');
      expect(screen.getByText(/Pégala solo en el script\. Nunca la escribas en un chat/)).toBeInTheDocument();
      expect(screen.getByText(/no se puede volver a ver/)).toBeInTheDocument();

      await user.click(button('Cerrar'));
      expect(document.body.innerHTML).not.toContain('clave-inventada');
      await openKey(user);
      expect(screen.queryByRole('textbox', { name: 'Clave' })).not.toBeInTheDocument();
      expect(JSON.stringify({ ...window.localStorage })).not.toContain('clave-inventada');
      expect(window.location.href).not.toContain('clave-inventada');
      expect(sent(db, 'fin_create_ingest_key')).toHaveLength(1);
    });

    it('leaves no copy in the sheet that animates out', async () => {
      const { user } = await setup();
      await create(user);
      Element.prototype.animate = vi.fn() as unknown as typeof Element.prototype.animate;
      try {
        await user.click(button('Cerrar'));
        const ghost = document.querySelector('.sheet-ghost')!;
        expect(ghost).not.toBeNull();
        expect(ghost.querySelector('textarea')!.value).toBe('');
        expect(ghost.innerHTML).not.toContain('clave-inventada');
      } finally {
        delete (Element.prototype as { animate?: unknown }).animate;
        document.querySelectorAll('.sheet-ghost').forEach((ghost) => ghost.remove());
      }
    });

    it('can be copied', async () => {
      const { user } = await setup();
      await create(user);
      await user.click(button('Copiar clave'));
      expect(await navigator.clipboard.readText()).toBe('clave-inventada-1');
      expect(screen.getByText('Clave copiada.')).toBeInTheDocument();
    });

    it('says when copying fails and leaves it selected', async () => {
      const { user } = await setup();
      await create(user);
      vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
      await user.click(button('Copiar clave'));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'No se pudo copiar. Selecciona la clave y cópiala a mano.',
      );
      const box = keyField() as HTMLTextAreaElement;
      expect(box.selectionEnd - box.selectionStart).toBe('clave-inventada-1'.length);
    });

    it('asks before replacing one that exists', async () => {
      const { db, user } = await setup(connected());
      await openKey(user);
      expect(screen.getByText(/el script que tienes ahora deja de funcionar/)).toBeInTheDocument();
      expect(sent(db, 'fin_create_ingest_key')).toHaveLength(0);
      await user.click(button('Crear otra clave'));
      expect(await screen.findByRole('textbox', { name: 'Clave' })).toHaveValue('clave-inventada-1');
    });

    it('says when it could not be created', async () => {
      const { db, user } = await setup();
      await openKey(user);
      db.fail('fin_create_ingest_key');
      await user.click(button('Crear la clave'));
      expect(await screen.findByRole('alert')).toHaveTextContent('No sabemos si se guardó.');
      expect(screen.queryByRole('textbox', { name: 'Clave' })).not.toBeInTheDocument();
    });

    it('is revoked only after confirming', async () => {
      const { db, user } = await setup(connected());
      await user.click(await within(mail()).findByRole('button', { name: 'Anular clave' }));
      expect(sent(db, 'fin_revoke_ingest_key')).toHaveLength(0);
      expect(screen.getByText(/dejará de recibir los gastos del correo/)).toBeInTheDocument();
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Anular clave' }));
      await closed();
      expect(sent(db, 'fin_revoke_ingest_key')).toHaveLength(1);
      expect(await within(mail()).findByText(NOT_CONNECTED)).toBeInTheDocument();
    });
  });

  describe('the settings', () => {
    const openSettings = async (user: User) => {
      const open = within(mail()).getByRole('button', { name: 'Ajustes del correo' });
      await waitFor(() => expect(open).toBeEnabled());
      await user.click(open);
    };

    it('starts with the defaults and saves amounts as text', async () => {
      const { db, user } = await setup();
      await openSettings(user);
      expect(field('Monto de la nómina (opcional)')).toHaveValue('');
      expect(field('Monto alto')).toHaveValue('10,000.00');
      expect(field('Nombre del titular')).toHaveValue('');
      expect(field('Enviarme el resumen diario por correo')).toBeChecked();
      expect(screen.getByText('Se usa cuando el aviso del banco no dice cuánto te depositaron.')).toBeInTheDocument();
      expect(screen.getByText('Los gastos desde este monto quedan para revisar, pero cuentan.')).toBeInTheDocument();
      expect(screen.getByText('Sirve para reconocer las transferencias a tus propias cuentas.')).toBeInTheDocument();

      await type(user, 'Monto de la nómina (opcional)', '45,000');
      await type(user, 'Monto alto', '7500.5');
      await type(user, 'Nombre del titular', 'Persona Inventada');
      await user.click(field('Enviarme el resumen diario por correo'));
      await user.click(button('Guardar'));
      await closed();
      expect(sent(db, 'fin_save_settings')[0]!.args).toEqual({
        p_payroll: '45000.00',
        p_high: '7500.50',
        p_holder: 'Persona Inventada',
        p_summary: false,
      });
      await openSettings(user);
      expect(field('Monto alto')).toHaveValue('7,500.50');
    });

    it('sends no payroll when it is empty, and asks for a high amount above zero', async () => {
      const { db, user } = await setup({
        settings: { payroll_amount: 100, high_amount: 50, holder_name: '', summary_email: false },
      });
      await openSettings(user);
      expect(field('Monto de la nómina (opcional)')).toHaveValue('100.00');
      await type(user, 'Monto de la nómina (opcional)', '');
      await type(user, 'Monto alto', '0');
      await user.click(button('Guardar'));
      expect(field('Monto alto')).toHaveAttribute('aria-invalid', 'true');
      expect(field('Monto alto')).toHaveFocus();
      expect(sent(db, 'fin_save_settings')).toHaveLength(0);
      await type(user, 'Monto alto', '60');
      await user.click(button('Guardar'));
      await closed();
      expect(sent(db, 'fin_save_settings')[0]!.args).toMatchObject({ p_payroll: null, p_high: '60.00' });
    });

    it('does not save over settings that changed while they were edited', async () => {
      const { db, user } = await setup();
      await openSettings(user);
      await type(user, 'Monto alto', '500');
      await db.client.rpc('fin_save_settings', { p_payroll: null, p_high: '900', p_holder: '', p_summary: true });
      await returnToApp();
      await user.click(button('Guardar'));
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Estos ajustes cambiaron mientras los editabas. Ciérralos y ábrelos de nuevo.',
      );
      expect(field('Monto alto')).toHaveValue('500');
      expect(sent(db, 'fin_save_settings')).toHaveLength(1);
    });
  });
});

describe('the rules', () => {
  const RULES = [
    { id: 'r1', contains: 'Cafetería Uno', category_id: 'food' },
    { id: 'r2', contains: 'BANCO DOS', category_id: 'debts' },
    { id: 'r3', contains: 'tienda vieja', category_id: 'old' },
  ];
  const rules = () => section('Reglas');
  const openList = async (user: User) =>
    user.click(await within(rules()).findByRole('button', { name: 'Ver las 3 reglas' }));
  const rows = () => within(rules()).queryAllByRole('listitem').map((row) => row.textContent);

  it('are collapsed to a count, which opens the list', async () => {
    const { user } = await setup({ rules: RULES });
    const toggle = await within(rules()).findByRole('button', { name: 'Ver las 3 reglas' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(rows()).toEqual([]);
    expect(screen.getByText(/Si varias coinciden, gana la del texto más largo/)).toBeInTheDocument();
    expect(screen.getByText(/solo afectan a los gastos nuevos/)).toBeInTheDocument();
    await user.click(toggle);
    expect(button('Ocultar reglas')).toHaveAttribute('aria-expanded', 'true');
    expect(rows()).toEqual([
      'BANCO DOSDeudas',
      'Cafetería UnoComida',
      'tienda viejaAntigua · archivada: no se aplica',
    ]);
  });

  it('are searched without accents or capitals, by text and by category', async () => {
    const { user } = await setup({ rules: RULES });
    await openList(user);
    await type(user, 'Buscar regla', 'CAFETERIA');
    expect(rows()).toEqual(['Cafetería UnoComida']);
    await type(user, 'Buscar regla', 'deúdas');
    expect(rows()).toEqual(['BANCO DOSDeudas']);
    await type(user, 'Buscar regla', 'zzz');
    expect(screen.getByText('Ninguna regla coincide.')).toBeInTheDocument();
  });

  it('adds one', async () => {
    const { db, user } = await setup();
    expect(await within(rules()).findByText('Todavía no tienes reglas.')).toBeInTheDocument();
    await user.click(button('Añadir regla'));
    await user.click(button('Guardar'));
    expect(field('El comercio contiene')).toHaveAttribute('aria-invalid', 'true');
    expect(field('El comercio contiene')).toHaveFocus();
    await type(user, 'El comercio contiene', ' á ');
    await user.click(button('Guardar'));
    expect(screen.getByRole('alert')).toHaveTextContent('Escribe al menos 2 letras o números.');
    await type(user, 'El comercio contiene', 'Mercado');
    await user.click(button('Guardar'));
    expect(screen.getByRole('alert')).toHaveTextContent('Elige una categoría.');
    expect(within(field('Categoría')).queryByRole('option', { name: /Antigua/ })).not.toBeInTheDocument();
    await user.selectOptions(field('Categoría'), 'food');
    await user.click(button('Guardar'));
    await closed();
    expect(sent(db, 'fin_save_rule')[0]!.args).toEqual({ p_id: null, p_contains: 'Mercado', p_category: 'food' });
    expect(await within(rules()).findByRole('button', { name: 'Ver la regla' })).toBeInTheDocument();
  });

  it('changes one', async () => {
    const { db, user } = await setup({ rules: RULES });
    await openList(user);
    await user.click(within(rules()).getByRole('button', { name: /^BANCO DOS/ }));
    expect(field('Categoría')).toHaveValue('debts');
    await user.selectOptions(field('Categoría'), 'food');
    await user.click(button('Guardar'));
    await closed();
    expect(sent(db, 'fin_save_rule')[0]!.args).toEqual({ p_id: 'r2', p_contains: 'BANCO DOS', p_category: 'food' });
  });

  it('deletes one after confirming', async () => {
    const { db, user } = await setup({ rules: RULES });
    await openList(user);
    await user.click(within(rules()).getByRole('button', { name: /^BANCO DOS/ }));
    await user.click(button('Borrar regla'));
    expect(screen.getByText(/conservan su categoría/)).toBeInTheDocument();
    expect(sent(db, 'fin_delete_rule')).toHaveLength(0);
    await user.click(button('Sí, borrar'));
    await closed();
    expect(sent(db, 'fin_delete_rule')[0]!.args).toEqual({ p_id: 'r2' });
    await waitFor(() => expect(rows()).toHaveLength(2));
  });

  it.each([
    [
      { code: '23505', message: 'duplicate key value violates unique constraint "fin_rules_user_id_fin_normalize_idx"' },
      'Ya tienes una regla con ese texto.',
    ],
    [
      { code: '23514', message: 'new row for relation "fin_rules" violates check constraint "fin_rules_contains_check"' },
      'El texto de la regla necesita al menos 2 letras o números.',
    ],
    [{ code: 'P0001', message: 'category_archived' }, 'Esta categoría está archivada. Recupérala para usarla.'],
  ])('says why a rule was refused: %o', async (refusal, message) => {
    const { db, user } = await setup({ rules: RULES });
    await openList(user);
    await user.click(within(rules()).getByRole('button', { name: /^BANCO DOS/ }));
    db.fail('fin_save_rule', refusal);
    await user.click(button('Guardar'));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(field('El comercio contiene')).toHaveValue('BANCO DOS');
  });

  it('asks for another category when the one of the rule is archived', async () => {
    const { db, user } = await setup({ rules: RULES });
    await openList(user);
    await user.click(within(rules()).getByRole('button', { name: /^tienda vieja/ }));
    await user.click(button('Guardar'));
    expect(screen.getByRole('alert')).toHaveTextContent('Esta categoría está archivada. Elige otra.');
    expect(sent(db, 'fin_save_rule')).toHaveLength(0);
  });

  it('does not save over a rule that changed while it was edited', async () => {
    const { db, user } = await setup({ rules: RULES });
    await openList(user);
    await user.click(within(rules()).getByRole('button', { name: /^BANCO DOS/ }));
    await type(user, 'El comercio contiene', 'banco tres');
    await db.client.rpc('fin_delete_rule', { p_id: 'r2' });
    await returnToApp();
    await user.click(button('Guardar'));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Esta regla cambió mientras la editabas. Ciérrala y ábrela de nuevo.',
    );
    expect(field('El comercio contiene')).toHaveValue('banco tres');
    expect(sent(db, 'fin_save_rule')).toHaveLength(0);
  });

  it('leaves the rest of Ajustes alone when they cannot be loaded', async () => {
    const db = createFakeDb(seed());
    db.fail('fin_rules');
    render(<App config={config} client={createFakeAuth(session, db).client} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron cargar las reglas.');
    expect(group('Categorías')).toBeInTheDocument();
  });
});

describe('a sheet whose data changed elsewhere', () => {
  it('does not save a rate', async () => {
    const { db, user } = await setup();
    await openRate(user);
    await type(user, 'Pesos por dólar', '62');
    await db.client.rpc('fin_set_rate', { p_month: '2027-01-01', p_rate: '63' });
    await returnToApp();
    await user.click(button('Guardar'));
    expect(screen.getByRole('alert')).toHaveTextContent('Esta tasa cambió mientras la editabas.');
    expect(field('Pesos por dólar')).toHaveValue('62');
    expect(sent(db, 'fin_set_rate')).toHaveLength(1);
  });
});

it('signs out', async () => {
  const { auth, user } = await setup();
  await user.click(button('Salir de la sesión'));
  await waitFor(() => expect(auth.auth.signOut).toHaveBeenCalled());
});
