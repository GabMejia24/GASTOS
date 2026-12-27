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
  /** Asks again. It does nothing while the same question is already on its way. */
  retry: () => void;
};

type Held<T> = { key: string; status: ReadStatus; data: T | null; stale: boolean };

const nothing = <T>(key: string): Held<T> => ({ key, status: 'loading', data: null, stale: false });

/** Counts the requests, to tell which of two answers was asked for later. */
let requests = 0;

/**
 * Reads something besides the data of `useFinance`, when `key` changes and after each new read
 * of that data. `key` must say everything `question` asks for: a new `question` alone reads
 * nothing. With `keep`, the last answer to a key is shown at once the next time, while it is
 * read anew, unless the data of `useFinance` was read again since it was asked for.
 */
export function useRead<T>(
  key: string,
  question: (api: FinanceReader) => Promise<T>,
  { keep = false } = {},
): Read<T> {
  const { ask, version, stale: sourceStale, kept } = useReadSource();
  const first = (): Held<T> => {
    const last = keep ? kept.get(key) : undefined;
    return last?.version === version ? { key, status: 'ready', data: last.data as T, stale: false } : nothing(key);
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
    ask(question).then(
      (data) => {
        // Also when the reader left, but never over the answer to a later request.
        if (keep && !((kept.get(key)?.request ?? 0) > request)) kept.set(key, { data, version, request });
        arrived(() => ({ key, status: 'ready', data, stale: false }));
      },
      // The key may have changed on screen before its own read starts.
      () =>
        arrived((before) => {
          if (before.key !== key) return before;
          return before.data === null ? { ...before, status: 'failed' } : { ...before, stale: true };
        }),
    );
  }, [ask, keep, kept]);

  useEffect(start, [start, key, version]);

  const shown = held.key === key ? held : first();

  // Stale data of the provider means it reads again by itself when the network returns, and
  // that read brings this one: asking here too would ask twice.
  const retryOnline = !sourceStale && (shown.status === 'failed' || shown.stale);
  useEffect(() => {
    if (!retryOnline) return;
    window.addEventListener('online', start);
    return () => window.removeEventListener('online', start);
  }, [retryOnline, start]);

  return { status: shown.status, data: shown.data, stale: shown.stale, retry: start };
}
