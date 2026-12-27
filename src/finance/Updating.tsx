import { useEffect, useState } from 'react';

/** A refresh that takes less than this says nothing, so that it does not flash. */
const AFTER = 400;

/**
 * Says quietly, out of the flow so nothing moves, that what is beside it is being read anew.
 * It stays in the page so that the words are announced when they come.
 */
export function Updating({ on, announce = true }: { on: boolean; announce?: boolean }) {
  const [due, setDue] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = window.setTimeout(() => setDue(true), AFTER);
    return () => {
      window.clearTimeout(timer);
      setDue(false);
    };
  }, [on]);

  return (
    <span className="updating" aria-live={announce ? 'polite' : undefined}>
      {on && due ? 'Actualizando…' : ''}
    </span>
  );
}
