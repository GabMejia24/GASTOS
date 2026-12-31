import { useState } from 'react';
import type { Answer } from '@/finance/useRead';

export const UNCHECKED = 'No se pudo comprobar si esto cambió. Revisa tu conexión e inténtalo de nuevo.';

/** Run before saving: why it must not be sent, or '' to send it. */
export type Check = () => Promise<string>;

/**
 * A check that what a sheet edits is still what it was when the sheet opened: saving the form
 * would undo what changed meanwhile. It compares once everything being read has arrived.
 * `shown` is what the screen had on opening and `current` brings it as it is now; `pick` takes
 * from either what the sheet edits: null when it is gone, undefined when it cannot be told.
 */
export function useUnchanged<S>(
  shown: S,
  current: () => Promise<Answer<S> | null>,
  pick: (source: S) => unknown,
  message: string,
): Check {
  const [opened] = useState(() => JSON.stringify(pick(shown)));
  return async () => {
    const now = await current();
    if (!now) return UNCHECKED;
    const value = pick(now.data);
    return value !== undefined && JSON.stringify(value) !== opened ? message : '';
  };
}
