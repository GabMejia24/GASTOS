import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLeave } from '@/auth/useLeave';
import { createFinanceApi, type DataClient, type FinanceApi, type FinanceReader } from '@/finance/api';
import {
  errorMessage,
  LOAD_FAILED,
  MONTH_FAILED,
  NEEDS_CONNECTION,
  ranOutOfTime,
  REFRESH_FAILED,
  SAVED_NOT_REFRESHED,
} from '@/finance/messages';
import { currentDay, currentMonth, msToNextDay } from '@/finance/months';
import type { Account, Balance, Category, MonthSummary, Result } from '@/finance/types';
import { dropSheets } from '@/ui/motion';

export type Data = {
  month: string;
  summary: MonthSummary;
  categories: Category[];
  accounts: Account[];
  balances: Balance[];
  firstRateMonth: string | null;
  /** The first month with a rate after `month`, the one on screen. */
  nextRateMonth: string | null;
};

/** The data as of the newest read, and the number that read has. */
export type Current = { data: Data; version: number };

type State =
  | { status: 'loading' }
  | { status: 'failed' }
  /** `notice` says why what is shown may be old; empty when it is not. `version` grows with each new data. */
  | { status: 'ready'; data: Data; notice: string; version: number };

/** `following` means the month was the current one when chosen, so it moves with the calendar. */
type Wanted = { month: string; following: boolean };

/** Coming back to the app reads again, but not more often than this. */
const RETURN_GAP = 30_000;

type Finance = Data & {
  status: 'loading' | 'failed' | 'ready';
  /** The last read failed, so what is shown may be old. */
  stale: boolean;
  setMonth: (month: string) => Promise<Result>;
  reload: () => Promise<void>;
  /**
   * The data once nothing is being read, asking once more if the last read failed, unless the one
   * waited for ran out of time; null when it cannot be known. It asks nothing when what is on
   * screen is current.
   */
  current: () => Promise<Current | null>;
  /** Saves a change and reads again. It never throws. */
  run: (change: (api: FinanceApi) => Promise<void>) => Promise<Result>;
};

/**
 * The last answer of such a read, with the version of the data when it was asked for. `stale`
 * once reading it again failed; `data` is undefined if nothing was ever read. `request` orders
 * the answers.
 */
type Kept = { data: unknown; version: number; stale: boolean; request: number };

/** For reads that are not part of the data every screen has. */
type Source = {
  /** Changes with every successful read of the data: what was read besides it may be old. */
  version: number;
  /** The last read of the data failed: it is read again when the network returns. */
  stale: boolean;
  /** See `current` of the data. */
  current: () => Promise<Current | null>;
  /** The data is being read because the user came back, which brings these reads too. */
  returning: () => boolean;
  /** Asks the database, only if it would be as this account. */
  ask: <T>(question: (api: FinanceReader) => Promise<T>) => Promise<T>;
  /** Answers worth showing again while they are read anew, by key. They go with the account. */
  kept: Map<string, Kept>;
};

const FinanceContext = createContext<(Finance & Source & { notice: string }) | null>(null);

function useProvided() {
  const value = useContext(FinanceContext);
  if (!value) throw new Error('useFinance needs a FinanceProvider');
  return value;
}

/** The data of the account. Only reachable once it has been read. */
export const useFinance = (): Finance => useProvided();

/** What `useRead` is made of. */
export const useReadSource = (): Source => useProvided();

/** What to tell the user when the data is stale. */
export const useStaleNotice = () => useProvided().notice;

type Props = {
  client: DataClient;
  /** Whether requests would go out as this account right now. */
  signedIn: () => Promise<boolean>;
  children: ReactNode;
};

/** Holds one account's data: give it a `key` per account, so nothing carries over. */
export function FinanceProvider({ client, signedIn, children }: Props) {
  const alive = useRef(true);
  const [api] = useState(() => createFinanceApi(client, () => alive.current));
  const [state, setState] = useState<State>({ status: 'loading' });
  const [kept] = useState(() => new Map<string, Kept>());
  /** Today, held so that what depends on the date is shown again when it changes. */
  const [day, setDay] = useState(() => currentDay());
  /** The month the newest read asks for. */
  const wanted = useRef<Wanted>({ month: currentMonth(), following: true });
  /** The one on screen. */
  const shown = useRef<Wanted | null>(null);
  const sequence = useRef(0);
  const latest = useRef<Promise<{ error?: unknown }>>(Promise.resolve({}));
  /** The newest read has not ended. */
  const reading = useRef(false);
  /** A change was saved and nothing read after it has arrived. */
  const unread = useRef(false);
  /** Nothing was read, or what is shown may be old: worth reading when the network returns. */
  const behind = useRef(false);
  behind.current = state.status === 'failed' || (state.status === 'ready' && state.notice !== '');
  /** When the last full read started. */
  const readAt = useRef(-Infinity);
  /** The read that coming back started, and whether it is still on its way. */
  const returned = useRef({ reading: false });
  /** What the newest read brought, and whether the one after it failed. They do not wait for a render. */
  const last = useRef<Current | null>(null);
  const old = useRef(false);
  const leave = useLeave();

  // Signing out or changing account takes this down, and with it whatever its sheets showed.
  useLayoutEffect(() => dropSheets, []);

  /** Every read goes through here, so none is sent in the name of another account. */
  const ask = useCallback(
    async <T,>(question: (api: FinanceReader) => Promise<T>): Promise<T> => {
      // Without a usable session the request would go out as nobody. Offline, asking for the
      // session can take as long as the client keeps trying to refresh it.
      if (!navigator.onLine || !(await signedIn())) throw { code: '', message: 'Failed to fetch' };
      return question(api);
    },
    [api, signedIn],
  );

  /**
   * Reads everything for the wanted month, so the month and its numbers change together.
   * It never writes: opening the app must leave the account as it was.
   * Only the newest read counts: an older one resolves with the outcome of the newest.
   * A `quiet` read leaves no notice when it fails, because its caller says so.
   */
  const read = useCallback(
    (quiet = false) => {
      const own = ++sequence.current;
      const asked = wanted.current;
      readAt.current = Date.now();
      reading.current = true;

      const fetchAll = async (api: FinanceReader): Promise<Data> => {
        const [summary, categories, accounts, balances, firstRateMonth, nextRateMonth] = await Promise.all([
          api.summary(asked.month),
          api.categories(),
          api.accounts(),
          api.balances(),
          api.firstRateMonth(),
          api.nextRateMonth(asked.month),
        ]);
        return { month: asked.month, summary, categories, accounts, balances, firstRateMonth, nextRateMonth };
      };

      const outcome: Promise<{ error?: unknown }> = ask(fetchAll).then(
        (data) => {
          if (own !== sequence.current) return latest.current;
          reading.current = false;
          shown.current = asked;
          unread.current = false;
          last.current = { data, version: own };
          old.current = false;
          setState({ status: 'ready', data, notice: '', version: own });
          return {};
        },
        (error: unknown) => {
          if (own !== sequence.current) return latest.current;
          reading.current = false;
          if (shown.current) wanted.current = shown.current;
          const notice = unread.current ? SAVED_NOT_REFRESHED : quiet ? '' : REFRESH_FAILED;
          if (notice) old.current = true;
          setState((previous) => {
            if (previous.status !== 'ready') return { status: 'failed' };
            return notice ? { ...previous, notice } : previous;
          });
          return { error };
        },
      );
      latest.current = outcome;
      return outcome;
    },
    [ask],
  );

  const reload = useCallback(async () => {
    const { month, following } = wanted.current;
    if (following && month !== currentMonth()) wanted.current = { month: currentMonth(), following };
    setState((previous) => (previous.status === 'failed' ? { status: 'loading' } : previous));
    await read();
  }, [read]);

  const current = useCallback(async (): Promise<Current | null> => {
    const settled = async () => {
      let seen, outcome;
      do {
        seen = latest.current;
        outcome = await seen;
      } while (seen !== latest.current);
      return outcome;
    };
    const waits = reading.current;
    const { error } = await settled();
    // After a time limit a second wait, maybe as long, would only keep the form locked.
    if (old.current && !(waits && ranOutOfTime(error))) {
      // Sends its request before it returns.
      void reload();
      await settled();
    }
    return old.current ? null : last.current;
  }, [reload]);

  const setMonth = useCallback(
    async (month: string): Promise<Result> => {
      wanted.current = { month, following: month === currentMonth() };
      const { error } = await read(true);
      return error ? { ok: false, message: MONTH_FAILED } : { ok: true };
    },
    [read],
  );

  const run = useCallback(
    async (change: (api: FinanceApi) => Promise<void>): Promise<Result> => {
      // Said at once, with what was typed left in place.
      if (!navigator.onLine || !(await signedIn())) return { ok: false, message: NEEDS_CONNECTION };
      try {
        await change(api);
      } catch (error) {
        const message = errorMessage(error);
        // The screen may be what is wrong, or the change may have arrived after all.
        const reread = read();
        // After a time limit the outcome is already known to be unknown: a second wait, maybe
        // as long, would only keep the form locked. The read goes on and reports by itself.
        if (!ranOutOfTime(error)) await reread;
        return { ok: false, message };
      }
      unread.current = true;
      await read();
      return { ok: true };
    },
    [api, read, signedIn],
  );

  /** Reads again keeping what is on screen, so nothing blanks and no sheet closes. */
  const reread = useCallback(() => {
    const own = { reading: true };
    returned.current = own;
    void reload().finally(() => (own.reading = false));
  }, [reload]);

  const returning = useCallback(() => returned.current.reading, []);

  /** A sign that the user is back. What is old is read at once. */
  const comeBack = useCallback(() => {
    // Several signs come together, and one read is enough for them.
    if (returned.current.reading || document.visibilityState !== 'visible') return;
    if (behind.current || Date.now() - readAt.current >= RETURN_GAP) reread();
  }, [reread]);

  useEffect(() => {
    alive.current = true;
    void read();
    // Focus does not bubble, so here it is only that of the window.
    const signs = ['online', 'focus'];
    signs.forEach((sign) => window.addEventListener(sign, comeBack));
    return () => {
      alive.current = false;
      signs.forEach((sign) => window.removeEventListener(sign, comeBack));
    };
  }, [read, comeBack]);

  // While the app stays in sight, nothing else tells that the day changed.
  useEffect(() => {
    let seen = currentDay();
    let timer: number | undefined;
    const arm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        check();
        arm();
      }, msToNextDay());
    };
    function check() {
      const now = currentDay();
      // Hidden, it waits until it is seen again, which reads anyway.
      if (now === seen || document.visibilityState !== 'visible') return;
      seen = now;
      setDay(now);
      reread();
    }
    // A device that slept may fire the timer late: the first sign of use looks at the date too.
    const woke = () => {
      const before = seen;
      check();
      if (seen !== before) arm();
    };
    const shownAgain = () => {
      if (document.visibilityState !== 'visible') return;
      const before = seen;
      seen = currentDay();
      setDay(seen);
      arm();
      // A new day is read whatever was read before.
      if (seen !== before) reread();
      else comeBack();
    };
    arm();
    const signs = ['focus', 'pointerdown', 'keydown'];
    signs.forEach((sign) => window.addEventListener(sign, woke, true));
    document.addEventListener('visibilitychange', shownAgain);
    return () => {
      window.clearTimeout(timer);
      signs.forEach((sign) => window.removeEventListener(sign, woke, true));
      document.removeEventListener('visibilitychange', shownAgain);
    };
  }, [reread, comeBack]);

  const value = useMemo(
    () =>
      state.status === 'ready'
        ? {
            ...state.data,
            status: state.status,
            stale: state.notice !== '',
            notice: state.notice,
            version: state.version,
            ask,
            returning,
            kept,
            setMonth,
            reload,
            current,
            run,
          }
        : null,
    // `day` is not handed out: it is here so that the screens count the days again.
    [state, day, ask, returning, kept, setMonth, reload, current, run],
  );

  if (value) return <FinanceContext value={value}>{children}</FinanceContext>;
  return (
    <main className="loading">
      {state.status === 'loading' ? (
        <p role="status">Cargando</p>
      ) : (
        <>
          <p role="alert">{LOAD_FAILED}</p>
          <button className="button" type="button" onClick={() => void reload()}>
            Volver a intentar
          </button>
          {/* Whatever keeps the data from loading must not keep the user in. */}
          <button className="button secondary" type="button" onClick={() => void leave()}>
            Salir de la sesión
          </button>
        </>
      )}
    </main>
  );
}
