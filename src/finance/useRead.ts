import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FinanceReader } from '@/finance/api';
import { useReadSource } from '@/finance/FinanceProvider';

export type ReadStatus = 'loading' | 'failed' | 'ready';

export type Read<T> = {
  /** `failed` only without data: what was read stays even if reading it again fails. */
  status: ReadStatus;
  data: T | null;
  /** Reading `data` again failed, so it may be old. */
  stale: boolean;
  /** `data` was asked before the data of `useFinance` was read again, and its own answer is on its way. */
  updating: boolean;
  /** Asks again. It does nothing while the same question is already on its way. */
  retry: () => void;
};

/** `version` is that of the data when `data` was asked for. */
type Held<T> = { key: string; status: ReadStatus; data: T | null; stale: boolean; version: number };

const nothing = <T>(key: string): Held<T> => ({ key, status: 'loading', data: null, stale: false, version: 0 });

/** Counts the requests, to tell which of two answers was asked for later. */
let requests = 0;

/**
 * Reads something besides the data of `useFinance`, when `key` changes and after each new read
 * of that data. `key` must say everything `question` asks for: a new `question` alone reads
 * nothing. With `keep`, the last answer to a key is shown at once the next time, while it is
 * read anew, unless the data of `useFinance` was read again since it was asked for. One that
 * reading again failed for is shown anyway, still said to be stale.
 */
export function useRead<T>(
  key: string,
  question: (api: FinanceReader) => Promise<T>,
  { keep = false } = {},
): Read<T> {
  const { ask, version, stale: sourceStale, returning, kept } = useReadSource();
  const first = (): Held<T> => {
    const last = keep ? kept.get(key) : undefined;
    if (last?.data === undefined || (last.version !== version && !last.stale)) return nothing(key);
    return { key, status: 'ready', data: last.data as T, stale: last.stale, version: last.version };
  };
  const [held, setHeld] = useState<Held<T>>(first);
  // Dropped while rendering, so no frame shows the data of one key under another.
  if (held.key !== key) setHeld(first());

  const latest = useRef({ key, version, question });
  useLayoutEffect(() => {
    latest.current = { key, version, question };
  });
  /** The newest request on its way. An answer to any other is dropped. */
  const running = useRef<{ of: string } | null>(null);

  const start = useCallback(() => {
    const { key, version, question } = latest.current;
    const of = `${version} ${key}`;
    if (running.current?.of === of) return;
    const own = { of };
    running.current = own;
    const request = ++requests;
    setHeld((before) => (before.status === 'failed' ? nothing(key) : before));
    const arrived = (next: (before: Held<T>) => Held<T>) => {
      if (running.current !== own) return;
      running.current = null;
      setHeld(next);
    };
    /** Keeps what this request found, unless a later one has been answered already. */
    const remember = (found: { data: unknown; version: number; stale: boolean }) => {
      if (keep && !((kept.get(key)?.request ?? 0) > request)) kept.set(key, { ...found, request });
    };
    ask(question).then(
      (data) => {
        // Also when the reader left.
        remember({ data, version, stale: false });
        arrived(() => ({ key, status: 'ready', data, stale: false, version }));
      },
      () => {
        const last = kept.get(key);
        remember({ data: last?.data, version: last?.version ?? version, stale: true });
        // The key may have changed on screen before its own read starts.
        arrived((before) => {
          if (before.key !== key) return before;
          return before.data === null ? { ...before, status: 'failed' } : { ...before, stale: true };
        });
      },
    );
  }, [ask, keep, kept]);

  useEffect(start, [start, key, version]);

  const shown = held.key === key ? held : first();

  // Stale data of the provider means it reads again by itself when the network returns, and
  // that read brings this one: asking here too would ask twice.
  const retryOnline = !sourceStale && (shown.status === 'failed' || shown.stale);
  useEffect(() => {
    if (!retryOnline) return;
    // The provider listens too, and first, as this is only added after a failure: when it
    // reads again, asking here would ask twice.
    const again = () => {
      if (!returning()) start();
    };
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [retryOnline, returning, start]);

  const { status, data, stale } = shown;
  const updating = data !== null && !stale && shown.version < version;

  return { status, data, stale, updating, retry: start };
}
