import { type FormEvent, useRef, useState } from 'react';
import { useFinance } from '@/finance/FinanceProvider';
import { AmountField, ErrorText, SaveButton } from '@/finance/fields';
import { AMOUNT_PROBLEM, amountText, parseAmount } from '@/finance/money';
import { monthName } from '@/finance/months';
import type { CategoryMonth } from '@/finance/types';
import { useUnchanged } from '@/finance/useUnchanged';
import { useSave } from '@/finance/useSave';
import { Sheet } from '@/ui/Sheet';

type Props = {
  category: CategoryMonth & { id: string };
  /** The month on screen when the sheet was opened: that is the one saved. */
  month: string;
  onClose: () => void;
};

export function BudgetSheet({ category, month, onClose }: Props) {
  const [amount, setAmount] = useState(() => (category.budget ? amountText(category.budget) : ''));
  const [problem, setProblem] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const { busy, error, setError, save } = useSave();
  const finance = useFinance();
  const unchanged = useUnchanged(
    finance,
    finance.current,
    // Only the month on screen is read: from another one nothing can be told.
    ({ summary }) =>
      summary.month === month ? (summary.categories.find((c) => c.id === category.id)?.budget ?? 0) : undefined,
    'Este presupuesto cambió mientras lo editabas. Ciérralo y ábrelo de nuevo.',
  );

  function submit(event: FormEvent) {
    event.preventDefault();
    // An empty field takes the budget away.
    const value = amount.trim() === '' ? '0.00' : parseAmount(amount, { currency: 'DOP' });
    setProblem(value === null ? AMOUNT_PROBLEM : '');
    if (value === null) {
      setError('');
      field.current!.focus();
      return;
    }
    void save((api) => api.setBudget(category.id, month, value), onClose, unchanged);
  }

  return (
    <Sheet title={category.name} busy={busy} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <AmountField
          label="Presupuesto"
          currency="DOP"
          value={amount}
          onChange={setAmount}
          problem={problem}
          ref={field}
        />
        <p className="muted">Vale para {monthName(month).toLowerCase()} y los siguientes.</p>
        <ErrorText>{error}</ErrorText>
        <SaveButton busy={busy}>Guardar</SaveButton>
      </form>
    </Sheet>
  );
}
