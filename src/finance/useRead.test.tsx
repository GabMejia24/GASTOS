import { act, render, screen } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '@/auth/AuthProvider';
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
/** Whether the reader keeps its answers for the next time. */
let keeping = false;
/** What every render showed: the key asked for and what came with it. */
let renders: { key: string; status: string; ids: string[] | null; stale: boolean }[];

const ids = (key: string) => async (api: FinanceReader) =>
  (await api.categoryMovements('2027-01-01', key)).map((found) => found.id);

function Reader({ name }: { name: string }) {
  // A new function on every render.
  read = useRead(name, ids(name), { keep: keeping });
  renders.push({ key: name, status: read.status, ids: read.data, stale: read.stale });
  return (
    <p data-testid="read">
      {name} {read.status} {read.data?.join(',') ?? 'null'}
      {read.stale && ' stale'}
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

/** As the app does: the data of an account is on screen only while its session is. */
function Account({ db, signedIn }: { db: ReturnType<typeof createFakeDb>; signedIn: () => Promise<boolean> }) {
  const { status, userId } = useAuth();
  if (status !== 'signedIn') return <p>{status}</p>;
  return (
    <FinanceProvider key={userId} client={db.client} signedIn={signedIn}>
      <Screen />
    </FinanceProvider>
  );
}

function setup({ db = createFakeDb(seed()), signedIn = vi.fn(async () => true), strict = false } = {}) {
  const auth = createFakeAuth(session, db);
  const tree = (
    <AuthProvider client={auth.client} sessions={createSessionGuard(createSafeStorage(), 'gastos-test')}>
      <MemoryRouter>
        <Account db={db} signedIn={signedIn} />
      </MemoryRouter>
    </AuthProvider>
  );
  const view = render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  return { db, signedIn, auth, unmount: view.unmount };
}

const shows = (text: string) => vi.waitFor(() => expect(screen.getByTestId('read')).toHaveTextContent(text));
const sent = (db: ReturnType<typeof createFakeDb>) => db.calls.filter((call) => call.name === DETAIL);
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const offline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
const backOnline = () => act(async () => void window.dispatchEvent(new Event('online')));

/** The app is seen again, long enough after the last read for that to read anew. */
function seenAgain() {
  vi.setSystemTime(Date.now() + 30_000);
  return document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  renders = [];
  keeping = false;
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
    expect(renders[0]).toEqual({ key: 'food', status: 'loading', ids: null, stale: false });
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
    expect(renders[0]).toEqual({ key: 'home', status: 'loading', ids: null, stale: false });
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
    ['a return to the app', async () => void seenAgain()],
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

describe('data that may be old', () => {
  /** A read with data on screen whose next one failed. */
  async function outdated() {
    const setting = setup();
    await shows('food ready m-food');
    setting.db.fail(DETAIL);
    await act(() => finance.reload());
    await shows('food ready m-food stale');
    return setting;
  }

  it('is said after a failed read of the same key, until one succeeds', async () => {
    const { db } = await outdated();
    const answers = db.hold(DETAIL);
    act(() => read.retry());
    await vi.waitFor(() => expect(answers.waiting()).toBe(1));
    expect(read.stale).toBe(true);
    await act(async () => answers.stop());
    await vi.waitFor(() => expect(read.stale).toBe(false));
    expect(read.data).toEqual(['m-food']);
  });

  it('is not said of another key', async () => {
    await outdated();
    renders = [];
    act(() => chooseKey('home'));
    await shows('home ready m-home');
    expect(renders.every((r) => !r.stale)).toBe(true);
  });

  it('is not said while a read is on its way, nor without data', async () => {
    const { db } = setup();
    await shows('food ready m-food');
    await act(() => finance.reload());
    await vi.waitFor(() => expect(sent(db)).toHaveLength(2));
    await settle();
    expect(renders.every((r) => !r.stale)).toBe(true);
    db.fail(DETAIL);
    act(() => chooseKey('home'));
    await shows('home failed null');
    expect(read.stale).toBe(false);
  });
});

describe('keeping answers', () => {
  const another = (db: ReturnType<typeof createFakeDb>) => db.movements.push(movement('m-new', 'food'));
  const leave = () => act(() => showReader(false));
  const comeBack = () => {
    renders = [];
    act(() => showReader(true));
  };
  async function reading() {
    keeping = true;
    const setting = setup();
    await shows('food ready m-food');
    return setting;
  }

  it('shows the last answer at once on coming back, and reads it anew', async () => {
    const { db } = await reading();
    leave();
    another(db);
    comeBack();
    expect(renders[0]).toEqual({ key: 'food', status: 'ready', ids: ['m-food'], stale: false });
    await shows('food ready m-new,m-food');
  });

  it('says that a kept answer may be old when reading it again fails', async () => {
    const { db } = await reading();
    leave();
    db.fail(DETAIL);
    comeBack();
    await shows('food ready m-food stale');
  });

  it('drops an answer kept from before the data changed', async () => {
    await reading();
    leave();
    await act(() => finance.reload());
    comeBack();
    expect(renders[0]).toEqual({ key: 'food', status: 'loading', ids: null, stale: false });
    await shows('food ready m-food');
  });

  it('keeps an answer that arrives after the reader left', async () => {
    const { db } = await reading();
    another(db);
    const answers = db.hold(DETAIL);
    act(() => read.retry());
    await vi.waitFor(() => expect(answers.waiting()).toBe(1));
    leave();
    await act(async () => answers.stop());
    await settle();
    comeBack();
    expect(renders[0]!.ids).toEqual(['m-new', 'm-food']);
  });

  it('does not let an older request overwrite a newer kept answer', async () => {
    const { db } = await reading();
    const answers = db.hold(DETAIL);
    act(() => read.retry());
    await vi.waitFor(() => expect(answers.waiting()).toBe(1));
    leave();
    another(db);
    comeBack();
    await vi.waitFor(() => expect(answers.waiting()).toBe(2));
    await act(async () => answers.release(1));
    await act(async () => answers.release(0));
    await settle();
    leave();
    comeBack();
    expect(renders[0]!.ids).toEqual(['m-new', 'm-food']);
    await act(async () => answers.stop());
  });
});

describe('saying that it is updating', () => {
  async function held() {
    const setting = setup();
    await shows('food ready m-food');
    const answers = setting.db.hold(DETAIL);
    await act(() => finance.reload());
    await vi.waitFor(() => expect(answers.waiting()).toBe(1));
    return { ...setting, answers };
  }

  it('lasts from a new read of the data until its own answer', async () => {
    const { answers } = await held();
    expect(read.updating).toBe(true);
    await act(async () => answers.stop());
    await vi.waitFor(() => expect(read.updating).toBe(false));
  });

  it('gives way to the notice of a failure', async () => {
    const { db } = setup();
    await shows('food ready m-food');
    db.fail(DETAIL);
    await act(() => finance.reload());
    await shows('food ready m-food stale');
    expect(read.updating).toBe(false);
  });

  it('is not said without data, nor when the same data is asked again', async () => {
    const { db } = setup();
    expect(renders.every((r) => r.status !== 'ready')).toBe(true);
    await shows('food ready m-food');
    const answers = db.hold(DETAIL);
    act(() => read.retry());
    expect(read.updating).toBe(false);
    act(() => chooseKey('home'));
    expect(read.updating).toBe(false);
    await act(async () => answers.stop());
  });
});

describe('keeping the failure of an answer', () => {
  const leave = () => act(() => showReader(false));
  const comeBack = () => {
    renders = [];
    act(() => showReader(true));
  };
  async function reading() {
    keeping = true;
    const setting = setup();
    await shows('food ready m-food');
    return setting;
  }

  it('still says it may be old on coming back, until a newer answer', async () => {
    const { db } = await reading();
    db.fail(DETAIL);
    act(() => read.retry());
    await shows('food ready m-food stale');
    leave();
    const answers = db.hold(DETAIL);
    comeBack();
    expect(renders[0]).toEqual({ key: 'food', status: 'ready', ids: ['m-food'], stale: true });
    await vi.waitFor(() => expect(answers.waiting()).toBe(1));
    await act(async () => answers.stop());
    await shows('food ready m-food');
    expect(read.stale).toBe(false);
  });

  it('keeps it too after the data changed, with its notice', async () => {
    const { db } = await reading();
    db.fail(DETAIL);
    await act(() => finance.reload());
    await shows('food ready m-food stale');
    leave();
    comeBack();
    expect(renders[0]).toEqual({ key: 'food', status: 'ready', ids: ['m-food'], stale: true });
  });

  /** Two requests for one key, the second from a reader that came back. */
  async function twice(fails: 'older' | 'newer') {
    const { db } = await reading();
    const answers = db.hold(DETAIL);
    if (fails === 'older') db.fail(DETAIL);
    act(() => read.retry());
    await vi.waitFor(() => expect(answers.waiting()).toBe(1));
    leave();
    if (fails === 'newer') db.fail(DETAIL);
    comeBack();
    await vi.waitFor(() => expect(answers.waiting()).toBe(2));
    await act(async () => answers.release(1));
    await act(async () => answers.release(0));
    await settle();
    leave();
    comeBack();
    const first = renders[0]!;
    await act(async () => answers.stop());
    return first;
  }

  it('is not set by the failure of an older request', async () => {
    expect((await twice('older')).stale).toBe(false);
  });

  it('is not undone by the answer of an older request', async () => {
    expect((await twice('newer')).stale).toBe(true);
  });
});

describe('when the network returns', () => {
  it('reads again what failed', async () => {
    const db = createFakeDb(seed());
    db.fail(DETAIL);
    setup({ db });
    await shows('food failed null');
    await backOnline();
    await shows('food ready m-food');
    expect(sent(db)).toHaveLength(2);
  });

  it('reads again what may be old', async () => {
    const { db } = setup();
    await shows('food ready m-food');
    db.fail(DETAIL);
    await act(() => finance.reload());
    await shows('food ready m-food stale');
    await backOnline();
    await vi.waitFor(() => expect(read.stale).toBe(false));
    expect(sent(db)).toHaveLength(3);
  });

  it('reads once more, with the rest of the data, what was read well', async () => {
    const { db } = setup();
    await shows('food ready m-food');
    vi.setSystemTime(Date.now() + 30_000);
    await backOnline();
    await settle();
    expect(sent(db)).toHaveLength(2);
  });

  it('asks once when the provider reads again too', async () => {
    const { db } = setup();
    await shows('food ready m-food');
    db.fail(DETAIL);
    await act(() => finance.reload());
    await shows('food ready m-food stale');
    db.fail('fin_month_summary');
    await act(() => finance.reload());
    expect(finance.stale).toBe(true);
    expect(sent(db)).toHaveLength(2);
    const answers = db.hold(DETAIL);
    await backOnline();
    await vi.waitFor(() => expect(answers.waiting()).toBeGreaterThan(0));
    await settle();
    expect(sent(db)).toHaveLength(3);
    await act(async () => answers.stop());
    await vi.waitFor(() => expect(read.stale).toBe(false));
  });
});

describe('the protections of the account', () => {
  it('ignores the answer to a request sent before signing out', async () => {
    const error = vi.spyOn(console, 'error');
    const { db, auth } = setup();
    await shows('food ready m-food');
    const answers = db.hold(DETAIL);
    act(() => chooseKey('home'));
    await vi.waitFor(() => expect(answers.waiting()).toBe(1));
    act(() => auth.emit('SIGNED_OUT', null));
    expect(screen.getByText('signedOut')).toBeInTheDocument();
    renders = [];
    const before = db.calls.length;
    await act(async () => answers.stop());
    await settle();
    expect(renders).toEqual([]);
    expect(db.calls).toHaveLength(before);
    expect(screen.getByText('signedOut')).toBeInTheDocument();
    expect(error).not.toHaveBeenCalled();
  });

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
