import { useState } from 'react';

/**
 * Whether `live`, what a sheet edits as it is now, is no longer what it was when the sheet
 * opened: saving the form would undo what changed meanwhile. Null means it is gone, and
 * undefined that it cannot be told.
 */
export function useChanged(live: unknown): boolean {
  const [opened] = useState(() => JSON.stringify(live));
  return live !== undefined && JSON.stringify(live) !== opened;
}
