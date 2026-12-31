import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FinanceReader } from '@/finance/api';
import { useReadSource } from '@/finance/FinanceProvider';
import { ranOutOfTime } from '@/finance/messages';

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
  /**
   * The answer for the data as it is now: waits for what is on its way, asking once more if that
   * failed, unless it ran out of time; null when it cannot be known. It asks nothing when the
   * answer on screen is current.
   */
  current: () => Promise<Answer<T> | null>;
};

export type Answer<T> = { data: T };

/** A request on its way; `late` once it was given up on after its time limit. */
type Running<T> = { of: string; answer?: Promise<Answer<T> | null>; late?: boolean };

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
  const { ask, version, stale: sourceStale, returning, current: currentData, kept } = useReadSource();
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
  const running = useRef<Running<T> | null>(null);
  /** The last answer received, while nothing has failed since. */
  const answered = useRef<{ of: string; data: T } | null>(null);

  const start = useCallback((version = latest.current.version): Promise<Answer<T> | null> => {
    const { key, question } = latest.current;
    const of = `${version} ${key}`;
    if (running.current?.of === of) return running.current.answer!;
    const own: Running<T> = { of };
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
    own.answer = ask(question).then(
      (data) => {
        if (running.current === own) answered.current = { of, data };
        // Also when the reader left.
        remember({ data, version, stale: false });
        arrived(() => ({ key, status: 'ready', data, stale: false, version }));
        return { data };
      },
      (error: unknown) => {
        own.late = ranOutOfTime(error);
        if (running.current === own) answered.current = null;
        const last = kept.get(key);
        remember({ data: last?.data, version: last?.version ?? version, stale: true });
        // The key may have changed on screen before its own read starts.
        arrived((before) => {
          if (before.key !== key) return before;
          return before.data === null ? { ...before, status: 'failed' } : { ...before, stale: true };
        });
        return null;
      },
    );
    return own.answer;
  }, [ask, keep, kept]);

  useEffect(() => void start(), [start, key, version]);

  const current = useCallback(async () => {
    const tapped = running.current;
    const provided = await currentData();
    if (!provided) return null;
    const of = `${provided.version} ${latest.current.key}`;
    if (answered.current?.of === of) return { data: answered.current.data };
    // What was on its way when asked counts too: its wait was already spent.
    const pending = [running.current, tapped].find((request) => request?.of === of);
    if (!pending) return start(provided.version);
    // After a time limit a second wait, maybe as long, would only keep the form locked.
    return (await pending.answer!) ?? (pending.late ? null : start(provided.version));
  }, [currentData, start]);

  const shown = held.key === key ? held : first();

  // Stale data of the provider means it reads again by itself when the network returns, and
  // that read brings this one: asking here too would ask twice.
  const retryOnline = !sourceStale && (shown.status === 'failed' || shown.stale);
  useEffect(() => {
    if (!retryOnline) return;
    // The provider listens too, and first, as this is only added after a failure: when it
    // reads again, asking here would ask twice.
    const again = () => {
      if (!returning()) void start();
    };
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [retryOnline, returning, start]);

  const { status, data, stale } = shown;
  const updating = data !== null && !stale && shown.version < version;

  const retry = useCallback(() => void start(), [start]);

  return { status, data, stale, updating, retry, current };
}
