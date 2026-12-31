import { useEffect, useRef, useState } from 'react';
import type { FinanceApi } from '@/finance/api';
import { useFinance } from '@/finance/FinanceProvider';
import type { Check } from '@/finance/useUnchanged';

/**
 * One save at a time, with its message. `done` runs only while the form is still on screen.
 * A `check` runs first, already as part of saving, and may refuse it.
 */
export function useSave() {
  const { run } = useFinance();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // A state update is too late to stop a second tap in the same frame.
  const locked = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function save(change: (api: FinanceApi) => Promise<void>, done?: () => void, check?: Check) {
    if (locked.current) return false;
    locked.current = true;
    setBusy(true);
    setError('');
    if (check) {
      const problem = await check();
      // Nothing is sent for a form that is gone.
      if (!mounted.current || problem) {
        locked.current = false;
        if (mounted.current) {
          setBusy(false);
          setError(problem);
        }
        return false;
      }
    }
    const result = await run(change);
    locked.current = false;
    if (!mounted.current) return result.ok;
    setBusy(false);
    if (result.ok) done?.();
    else setError(result.message);
    return result.ok;
  }

  return { busy, error, setError, save };
}
