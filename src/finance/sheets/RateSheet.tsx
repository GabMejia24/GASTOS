import { type FormEvent, useRef, useState } from 'react';
import { useFinance } from '@/finance/FinanceProvider';
import { AmountField, ErrorText, SaveButton } from '@/finance/fields';
import { parseRate, rateText } from '@/finance/money';
import { currentMonth, monthName } from '@/finance/months';
import { useSave } from '@/finance/useSave';
import { Sheet } from '@/ui/Sheet';

type Props = {
  /** The month on screen when the sheet was opened: that is the one saved. */
  month: string;
  onClose: () => void;
};

export function RateSheet({ month, onClose }: Props) {
  const { summary, firstRateMonth } = useFinance();
  // As they were when the sheet opened, which is when the screen showed this month.
  const [before] = useState(() => ({ rate: summary.usdRate, first: firstRateMonth }));
  const [rate, setRate] = useState(() => (before.rate === null ? '' : rateText(before.rate)));
  const [problem, setProblem] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const { busy, error, setError, save } = useSave();

  function submit(event: FormEvent) {
    event.preventDefault();
    const read = parseRate(rate);
    setProblem(read.problem ?? '');
    if (read.rate === undefined) {
      setError('');
      field.current!.focus();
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
        <p className="muted">{reach(month, before.first)}</p>
        <ErrorText>{error}</ErrorText>
        <SaveButton busy={busy}>Guardar</SaveButton>
      </form>
    </Sheet>
  );
}

/**
 * Which months a change reaches, as fin_set_rate and fin_rate_for do it: a past month is
 * pinned apart from the ones after it, and the months before the first rate use that one.
 */
function reach(month: string, first: string | null): string {
  if (first === null) return 'Es la primera tasa: vale para todos los meses.';
  const past = month < currentMonth();
  if (first < month) return past ? 'Solo cambia este mes.' : 'Los meses siguientes empiezan con esta tasa.';
  return past ? 'Cambia este mes y los anteriores. Los siguientes no cambian.' : 'Vale para todos los meses.';
}
