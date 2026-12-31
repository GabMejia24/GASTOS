// The real client against a server that stops answering: nothing may wait for it forever.
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { authStorageKey } from '@/auth/storageKey';
import { createSupabaseClient } from '@/lib/supabase';
import { fakeRest } from '@/test/fakeRest';

const URL_ = 'https://example.supabase.co';
const MAYBE_SAVED = 'No sabemos si se guardó. Revisa la pantalla antes de repetirlo.';

/** Which requests get no answer. */
let silent: (address: string) => boolean = () => false;
let sent: string[] = [];

const server = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const address = String(input);
  sent.push(address);
  if (silent(address)) {
    // As fetch does: it only ends when its signal says so.
    return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
    });
  }
  return fakeRest(address) ?? new Response(null, { status: 204 });
}) as typeof fetch;

const after = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** Long enough after the last read for coming back to read anew. */
const becomeVisible = () =>
  act(async () => {
    vi.setSystemTime(Date.now() + 30_000);
    document.dispatchEvent(new Event('visibilitychange'));
  });

function setup() {
  const session = {
    access_token: 'test-token',
    refresh_token: 'test-refresh',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'user-a' },
  };
  localStorage.setItem(authStorageKey(URL_), JSON.stringify(session));
  const client = createSupabaseClient(URL_, 'test-key', { storage: localStorage, fetch: server });
  render(<App config={{ ok: true, url: URL_, key: 'test-key' }} client={client} />);
  return userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
}

beforeEach(() => {
  window.history.replaceState(null, '', '/ajustes');
  localStorage.clear();
  silent = () => false;
  sent = [];
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date('2027-03-10T12:00:00-04:00'));
});
afterEach(() => vi.useRealTimers());


describe('a server that stops answering', () => {
  it('frees the sheet of a save after 20 seconds, keeping what was typed', async () => {
    const user = setup();
    await user.click(await screen.findByRole('button', { name: 'Escribir la tasa' }));
    await user.type(screen.getByLabelText('Pesos por dólar'), '61');
    // The save, and also the read that follows it.
    silent = (address) => address.includes('/rest/v1/');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    await after(18_000);
    expect(screen.getByRole('button', { name: 'Guardando' })).toBeDisabled();
    await after(3_000);
    expect(screen.getByRole('alert')).toHaveTextContent(MAYBE_SAVED);
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeEnabled();
    expect(screen.getByLabelText('Pesos por dólar')).toHaveValue('61');
    expect(sent.filter((a) => a.includes('fin_set_rate'))).toHaveLength(1);
    // The read ends by itself and says the screen may be old.
    await after(21_000);
    expect(screen.getByText('No se pudieron actualizar tus datos.')).toBeInTheDocument();
  });

  it('ends the first load in the failure screen', async () => {
    silent = (address) => address.includes('/rest/v1/');
    setup();
    await after(100);
    expect(screen.getByRole('status')).toHaveTextContent('Cargando');
    await after(21_000);
    expect(screen.getByRole('alert')).toHaveTextContent('No se pudieron cargar tus datos.');
    expect(screen.getByRole('button', { name: 'Volver a intentar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Salir de la sesión' })).toBeInTheDocument();
  });

  it('keeps the data of a refresh, saying it may be old', async () => {
    setup();
    await screen.findByRole('button', { name: 'Escribir la tasa' });
    silent = (address) => address.includes('/rest/v1/');
    await becomeVisible();
    await after(21_000);
    // The parts with a read of their own may say theirs too.
    expect(screen.getByText('No se pudieron actualizar tus datos.')).toHaveAttribute('role', 'alert');
    expect(screen.getByRole('button', { name: 'Escribir la tasa' })).toBeInTheDocument();
  });
});
