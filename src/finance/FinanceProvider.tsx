import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLeave } from '@/auth/useLeave';
import { createFinanceApi, type DataClient, type FinanceApi } from '@/finance/api';
import {
  errorMessage,
  LOAD_FAILED,
  MONTH_FAILED,
  NEEDS_CONNECTION,
  REFRESH_FAILED,
  SAVED_NOT_REFRESHED,
} from '@/finance/messages';
import { currentMonth } from '@/finance/months';
import type { Account, Balance, Category, MonthSummary, Result } from '@/finance/types';

type Data = {
  month: string;
  summary: MonthSummary;
  categories: Category[];
  accounts: Account[];
  balances: Balance[];
  firstRateMonth: string | null;
};

type State =
  | { status: 'loading' }
  | { status: 'failed' }
  /** `notice` says why what is shown may be old; empty when it is not. */
  | { status: 'ready'; data: Data; notice: string };

/** `following` means the month was the current one when chosen, so it moves with the calendar. */
type Wanted = { month: string; following: boolean };

type Finance = Data & {
  status: 'loading' | 'failed' | 'ready';
  /** The last read failed, so what is shown may be old. */
  stale: boolean;
  setMonth: (month: string) => Promise<Result>;
  reload: () => Promise<void>;
  /** Saves a change and reads again. It never throws. */
  run: (change: (api: FinanceApi) => Promise<void>) => Promise<Result>;
};

const FinanceContext = createContext<(Finance & { notice: string }) | null>(null);

function useProvided() {
  const value = useContext(FinanceContext);
  if (!value) throw new Error('useFinance needs a FinanceProvider');
  return value;
}

/** The data of the account. Only reachable once it has been read. */
export const useFinance = (): Finance => useProvided();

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
  /** The month the newest read asks for. */
  const wanted = useRef<Wanted>({ month: currentMonth(), following: true });
  /** The one on screen. */
  const shown = useRef<Wanted | null>(null);
  const sequence = useRef(0);
  const latest = useRef<Promise<{ error?: unknown }>>(Promise.resolve({}));
  /** A change was saved and nothing read after it has arrived. */
  const unread = useRef(false);
  /** Nothing was read, or what is shown may be old: worth reading when the network returns. */
  const behind = useRef(false);
  behind.current = state.status === 'failed' || (state.status === 'ready' && state.notice !== '');
  const leave = useLeave();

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

      async function fetchAll(): Promise<Data> {
        // Without a usable session the request would go out as nobody. Offline, asking for the
        // session can take as long as the client keeps trying to refresh it.
        if (!navigator.onLine || !(await signedIn())) throw { code: '', message: 'Failed to fetch' };
        const [summary, categories, accounts, balances, firstRateMonth] = await Promise.all([
          api.summary(asked.month),
          api.categories(),
          api.accounts(),
          api.balances(),
          api.firstRateMonth(),
        ]);
        return { month: asked.month, summary, categories, accounts, balances, firstRateMonth };
      }

      const outcome: Promise<{ error?: unknown }> = fetchAll().then(
        (data) => {
          if (own !== sequence.current) return latest.current;
          shown.current = asked;
          unread.current = false;
          setState({ status: 'ready', data, notice: '' });
          return {};
        },
        (error: unknown) => {
          if (own !== sequence.current) return latest.current;
          if (shown.current) wanted.current = shown.current;
          const notice = unread.current ? SAVED_NOT_REFRESHED : quiet ? '' : REFRESH_FAILED;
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
    [api, signedIn],
  );

  const reload = useCallback(async () => {
    const { month, following } = wanted.current;
    if (following && month !== currentMonth()) wanted.current = { month: currentMonth(), following };
    setState((previous) => (previous.status === 'failed' ? { status: 'loading' } : previous));
    await read();
  }, [read]);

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
        await read();
        return { ok: false, message };
      }
      unread.current = true;
      await read();
      return { ok: true };
    },
    [api, read, signedIn],
  );

  useEffect(() => {
    alive.current = true;
    void read();
    const refresh = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    const reconnected = () => {
      if (behind.current) void reload();
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', reconnected);
    return () => {
      alive.current = false;
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', reconnected);
    };
  }, [read, reload]);

  const value = useMemo(
    () =>
      state.status === 'ready'
        ? {
            ...state.data,
            status: state.status,
            stale: state.notice !== '',
            notice: state.notice,
            setMonth,
            reload,
            run,
          }
        : null,
    [state, setMonth, reload, run],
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
