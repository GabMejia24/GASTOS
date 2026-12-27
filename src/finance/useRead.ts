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

/**
 * Reads something besides the data of `useFinance`, when `key` changes and after each new read
 * of that data. `key` must say everything `question` asks for: a new `question` alone reads
 * nothing.
 */
export function useRead<T>(key: string, question: (api: FinanceReader) => Promise<T>): Read<T> {
  const { ask, version, stale: sourceStale } = useReadSource();
  const [held, setHeld] = useState<Held<T>>(() => nothing(key));
  // Dropped while rendering, so no frame shows the data of one key under another.
  if (held.key !== key) setHeld(nothing(key));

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
    setHeld((before) => (before.status === 'failed' ? nothing(key) : before));
    const arrived = (next: (before: Held<T>) => Held<T>) => {
      if (running.current !== own) return;
      running.current = null;
      setHeld(next);
    };
    ask(question).then(
      (data) => arrived(() => ({ key, status: 'ready', data, stale: false })),
      // The key may have changed on screen before its own read starts.
      () =>
        arrived((before) => {
          if (before.key !== key) return before;
          return before.data === null ? { ...before, status: 'failed' } : { ...before, stale: true };
        }),
    );
  }, [ask]);

  useEffect(start, [start, key, version]);

  const shown = held.key === key ? held : nothing<T>(key);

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
