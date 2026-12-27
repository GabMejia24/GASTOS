import { useLayoutEffect, useRef, useState } from 'react';
import { useFinance } from '@/finance/FinanceProvider';
import { ErrorText } from '@/finance/fields';
import { addMonths, currentMonth, monthName } from '@/finance/months';
import { Icon } from '@/ui/icons';

/** The month on screen, which every section shares, with the way to the ones before. */
export function MonthNav() {
  const { month, setMonth } = useFinance();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const last = month >= currentMonth();

  // Reaching the current month disables "next": the focus it may have goes to the other button.
  useLayoutEffect(() => {
    if (last && document.activeElement === next.current) previous.current!.focus();
  }, [last]);

  async function go(step: number) {
    // Not `disabled`, which would drop the keyboard focus.
    if (loading) return;
    setLoading(true);
    setError('');
    const result = await setMonth(addMonths(month, step));
    setLoading(false);
    if (!result.ok) setError(result.message);
  }

  return (
    <>
      <div className="months">
        <button
          ref={previous}
          type="button"
          aria-label="Mes anterior"
          aria-disabled={loading || undefined}
          onClick={() => void go(-1)}
        >
          <Icon name="navAnterior" />
        </button>
        <h2 aria-live="polite">{monthName(month)}</h2>
        <button
          ref={next}
          type="button"
          aria-label="Mes siguiente"
          aria-disabled={loading || undefined}
          disabled={last}
          onClick={() => void go(1)}
        >
          <Icon name="navSiguiente" />
        </button>
      </div>
      <ErrorText>{error}</ErrorText>
    </>
  );
}
