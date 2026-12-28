import { type FormEvent, useRef, useState } from 'react';
import { useFinance } from '@/finance/FinanceProvider';
import { AmountField, ErrorText, SaveButton } from '@/finance/fields';
import { parseRate, rateText } from '@/finance/money';
import { currentMonth, monthName } from '@/finance/months';
import { rateReach } from '@/finance/rateReach';
import { useChanged } from '@/finance/useChanged';
import { useSave } from '@/finance/useSave';
import { Sheet } from '@/ui/Sheet';

const MONTH_CHANGED = 'Cambió el mes. Revisa lo que cambia ahora y pulsa Guardar otra vez.';

type Props = {
  /** The month on screen when the sheet was opened: that is the one saved. */
  month: string;
  onClose: () => void;
};

export function RateSheet({ month, onClose }: Props) {
  const { summary, firstRateMonth, nextRateMonth } = useFinance();
  /** The calendar month the user has read the sentence in: what a change reaches depends on it. */
  const [readIn, setReadIn] = useState(() => currentMonth());
  // The text starts with the rate of this month, which is the one on screen when the sheet opens.
  const [rate, setRate] = useState(() => (summary.usdRate === null ? '' : rateText(summary.usdRate)));
  const [problem, setProblem] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const { busy, error, setError, save } = useSave();
  // Only the month on screen is read: from another one nothing can be told.
  const changed = useChanged(summary.month === month ? summary.usdRate : undefined);

  function submit(event: FormEvent) {
    event.preventDefault();
    const read = parseRate(rate);
    setProblem(read.problem ?? '');
    if (read.rate === undefined) {
      setError('');
      field.current!.focus();
      return;
    }
    const now = currentMonth();
    if (now !== readIn) {
      setReadIn(now);
      setError(MONTH_CHANGED);
      return;
    }
    if (changed) {
      setError('Esta tasa cambió mientras la editabas. Ciérrala y ábrela de nuevo.');
      return;
    }
    void save((api) => api.setRate(month, read.rate), onClose);
  }

  return (
    <Sheet title={`Tasa de ${monthName(month).toLowerCase()}`} busy={busy} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <AmountField
          label="Pesos por dólar"
          currency="DOP"
          value={rate}
          onChange={setRate}
          problem={problem}
          ref={field}
        />
        <p className="muted">{rateReach(month, firstRateMonth, nextRateMonth)}</p>
        <ErrorText>{error}</ErrorText>
        <SaveButton busy={busy}>Guardar</SaveButton>
      </form>
    </Sheet>
  );
}
