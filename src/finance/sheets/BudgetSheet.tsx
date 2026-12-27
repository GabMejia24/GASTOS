import { type FormEvent, useRef, useState } from 'react';
import { AmountField, ErrorText, SaveButton } from '@/finance/fields';
import { AMOUNT_PROBLEM, amountText, parseAmount } from '@/finance/money';
import { monthName } from '@/finance/months';
import type { CategoryMonth } from '@/finance/types';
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
    void save((api) => api.setBudget(category.id, month, value), onClose);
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
