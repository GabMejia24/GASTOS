import { act, render, screen } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/auth/AuthProvider';
import { createSafeStorage, createSessionGuard } from '@/auth/sessionGuard';
import type { FinanceReader } from '@/finance/api';
import { FinanceProvider, useFinance } from '@/finance/FinanceProvider';
import { useRead } from '@/finance/useRead';
import { createFakeAuth, session } from '@/test/fakeAuth';
import { createFakeDb } from '@/test/fakeDb';

const DETAIL = 'fin_category_movements';

const movement = (id: string, category_id: string, extra: Record<string, unknown> = {}) => ({
  id,
  category_id,
  occurred_on: '2027-01-10',
  type: 'expense',
  amount: 100,
  ...extra,
});

const seed = () => ({
  categories: [
    { id: 'food', name: 'Comida', icon: 'cubiertos' },
    { id: 'home', name: 'Hogar', icon: 'casa' },
  ],
  movements: [movement('m-food', 'food'), movement('m-home', 'home')],
});

let finance: ReturnType<typeof useFinance>;
let read: ReturnType<typeof useRead<string[]>>;
let chooseKey: (key: string) => void;
let showReader: (shown: boolean) => void;
/** What every render showed: the key asked for and what came with it. */
let renders: { key: string; status: string; ids: string[] | null }[];

const ids = (key: string) => async (api: FinanceReader) =>
  (await api.categoryMovements('2027-01-01', key)).map((found) => found.id);

function Reader({ name }: { name: string }) {
  // A new function on every render.
  read = useRead(name, ids(name));
  renders.push({ key: name, status: read.status, ids: read.data });
  return (
    <p data-testid="read">
      {name} {read.status} {read.data?.join(',') ?? 'null'}
    </p>
  );
}

function Screen() {
  finance = useFinance();
  const [key, setKey] = useState('food');
  const [shown, setShown] = useState(true);
  chooseKey = setKey;
  showReader = setShown;
  return shown ? <Reader name={key} /> : <p>sin lectura</p>;
}

function setup({ db = createFakeDb(seed()), signedIn = vi.fn(async () => true), strict = false } = {}) {
  const auth = createFakeAuth(session, db);
  const tree = (
    <AuthProvider client={auth.client} sessions={createSessionGuard(createSafeStorage(), 'gastos-test')}>
      <MemoryRouter>
        <FinanceProvider client={db.client} signedIn={signedIn}>
          <Screen />
        </FinanceProvider>
      </MemoryRouter>
    </AuthProvider>
  );
  const view = render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  return { db, signedIn, unmount: view.unmount };
}

const shows = (text: string) => vi.waitFor(() => expect(screen.getByTestId('read')).toHaveTextContent(text));
const sent = (db: ReturnType<typeof createFakeDb>) => db.calls.filter((call) => call.name === DETAIL);
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const offline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

beforeEach(() => {
  renders = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-20T12:00:00-04:00'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('reading', () => {
  it('asks once, without writing anything', async () => {
    const { db } = setup();
    await shows('food ready m-food');
    expect(renders[0]).toEqual({ key: 'food', status: 'loading', ids: null });
    expect(sent(db)).toEqual([{ name: DETAIL, args: { p_month: '2027-01-01', p_category: 'food' } }]);
    expect(db.names().filter((name) => /^fin_(save|set|archive|start)/.test(name))).toEqual([]);
  });

  it('asks once under StrictMode', async () => {
    const { db } = setup({ strict: true });
    await shows('food ready m-food');
    await settle();
    expect(sent(db)).toHaveLength(1);
  });

  it('does not ask again because the screen is shown again', async () => {
    const { db } = setup();
    await shows('food ready m-food');
    act(() => chooseKey('food'));
    await settle();
    expect(sent(db)).toHaveLength(1);
  });

  it('never shows the data of one key under another', async () => {
    const { db } = setup();
    await shows('food ready m-food');
    const answers = db.hold(DETAIL);
    renders = [];
    act(() => chooseKey('home'));
    expect(renders[0]).toEqual({ key: 'home', status: 'loading', ids: null });
    await vi.waitFor(() => expect(answers.waiting()).toBe(1));
    await act(async () => answers.stop());
    await shows('home ready m-home');
    expect(renders.filter((r) => r.ids).every((r) => r.ids!.join() === `m-${r.key}`)).toBe(true);
  });

  it('keeps the answer of the latest key when an older one arrives after it', async () => {
    const { db } = setup();
    await shows('food ready m-food');
    const answers = db.hold(DETAIL);
    act(() => chooseKey('home'));
    await vi.waitFor(() => expect(answers.waiting()).toBe(1));
    act(() => chooseKey('food'));
    // Back on a key before the other arrived: it starts from nothing.
    expect(screen.getByTestId('read')).toHaveTextContent('food loading null');
    await vi.waitFor(() => expect(answers.waiting()).toBe(2));
    await act(async () => answers.release(1));
    await shows('food ready m-food');
    await act(async () => answers.release(0));
    await settle();
    expect(screen.getByTestId('read')).toHaveTextContent('food ready m-food');
  });
});

describe('reading again', () => {
  const another = (db: ReturnType<typeof createFakeDb>) => db.movements.push(movement('m-new', 'food'));

  it.each([
    ['a save', () => finance.run((api) => api.setRate('2027-01-01', '61'))],
    ['"Actualizar"', () => finance.reload()],
    ['a return to the app', async () => void document.dispatchEvent(new Event('visibilitychange'))],
    [
      'midnight',
      async () => {
        vi.setSystemTime(new Date('2027-01-21T00:00:01-04:00'));
        window.dispatchEvent(new Event('focus'));
      },
    ],
  ])('follows %s, keeping what is on screen meanwhile', async (_, happens) => {
    const { db } = setup();
    await shows('food ready m-food');
    another(db);
    const answers = db.hold(DETAIL);
    await act(async () => void (await happens()));
    await vi.waitFor(() => expect(answers.waiting()).toBe(1));
    expect(screen.getByTestId('read')).toHaveTextContent('food ready m-food');
    await act(async () => answers.stop());
    await shows('food ready m-new,m-food');
    expect(sent(db)).toHaveLength(2);
  });

  it('asks once when the month and its data change together', async () => {
    const { db } = setup();
    await shows('food ready m-food');
    await act(async () => void (await finance.setMonth('2026-12-01')));
    await settle();
    expect(sent(db)).toHaveLength(2);
  });

  it('does not follow a read of the provider that failed', async () => {
    const { db } = setup();
    await shows('food ready m-food');
    db.fail('fin_month_summary');
    await act(() => finance.reload());
    await settle();
    expect(sent(db)).toHaveLength(1);
  });

  it('keeps the data when reading the same key again fails', async () => {
    const { db } = setup();
    await shows('food ready m-food');
    db.fail(DETAIL);
    await act(() => finance.reload());
    await vi.waitFor(() => expect(sent(db)).toHaveLength(2));
    await settle();
    expect(screen.getByTestId('read')).toHaveTextContent('food ready m-food');
  });

  it('lets only the newest version count', async () => {
    const { db } = setup();
    await shows('food ready m-food');
    const answers = db.hold(DETAIL);
    await act(() => finance.reload());
    await vi.waitFor(() => expect(answers.waiting()).toBe(1));
    another(db);
    await act(() => finance.reload());
    await vi.waitFor(() => expect(answers.waiting()).toBe(2));
    await act(async () => answers.release(1));
    await shows('food ready m-new,m-food');
    await act(async () => answers.release(0));
    await settle();
    expect(screen.getByTestId('read')).toHaveTextContent('food ready m-new,m-food');
  });
});

describe('retrying', () => {
  it('asks again after a failure without data', async () => {
    const db = createFakeDb(seed());
    db.fail(DETAIL);
    setup({ db });
    await shows('food failed null');
    const answers = db.hold(DETAIL);
    act(() => read.retry());
    expect(screen.getByTestId('read')).toHaveTextContent('food loading null');
    await vi.waitFor(() => expect(answers.waiting()).toBe(1));
    await act(async () => answers.stop());
    await shows('food ready m-food');
  });

  it('does not start a second request while one is running', async () => {
    const db = createFakeDb(seed());
    const answers = db.hold(DETAIL);
    setup({ db });
    await vi.waitFor(() => expect(answers.waiting()).toBe(1));
    act(() => {
      read.retry();
      read.retry();
    });
    await settle();
    expect(sent(db)).toHaveLength(1);
    await act(async () => answers.stop());
    await shows('food ready m-food');
  });

  it('works with data on screen, which stays', async () => {
    const { db } = setup();
    await shows('food ready m-food');
    const answers = db.hold(DETAIL);
    act(() => read.retry());
    await vi.waitFor(() => expect(answers.waiting()).toBe(1));
    expect(screen.getByTestId('read')).toHaveTextContent('food ready m-food');
    await act(async () => answers.stop());
    expect(sent(db)).toHaveLength(2);
  });
});

describe('the protections of the account', () => {
  it('fails at once offline, sending nothing', async () => {
    const { db, signedIn } = setup();
    await shows('food ready m-food');
    offline();
    signedIn.mockClear();
    act(() => chooseKey('home'));
    await shows('home failed null');
    expect(signedIn).not.toHaveBeenCalled();
    expect(sent(db)).toHaveLength(1);
  });

  it('sends nothing when requests would not go out as this account', async () => {
    const { db, signedIn } = setup();
    await shows('food ready m-food');
    signedIn.mockResolvedValue(false);
    act(() => chooseKey('home'));
    await shows('home failed null');
    expect(sent(db)).toHaveLength(1);
  });

  it('sends nothing once the screens of the account are gone', async () => {
    const { db, signedIn, unmount } = setup();
    await shows('food ready m-food');
    let answer!: (value: boolean) => void;
    signedIn.mockReturnValueOnce(new Promise<boolean>((resolve) => (answer = resolve)));
    act(() => chooseKey('home'));
    unmount();
    await act(async () => answer(true));
    await settle();
    expect(sent(db)).toHaveLength(1);
  });

  it('ignores what arrives after the reader left the screen', async () => {
    const error = vi.spyOn(console, 'error');
    const { db } = setup();
    await shows('food ready m-food');
    const answers = db.hold(DETAIL);
    act(() => chooseKey('home'));
    await vi.waitFor(() => expect(answers.waiting()).toBe(1));
    act(() => showReader(false));
    renders = [];
    await act(async () => answers.stop());
    await settle();
    expect(renders).toEqual([]);
    expect(error).not.toHaveBeenCalled();
  });

  it('gives no way to write', () => {
    const writes = (api: FinanceReader) => {
      // @ts-expect-error reading cannot save
      void api.setRate;
      // @ts-expect-error reading cannot start an account
      void api.start;
    };
    expect(writes).toBeTypeOf('function');
  });
});
