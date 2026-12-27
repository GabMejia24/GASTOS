import { type FormEvent, useRef, useState } from 'react';
import { useFinance } from '@/finance/FinanceProvider';
import { AmountField, ErrorText, SaveButton } from '@/finance/fields';
import { AMOUNT_PROBLEM, amountText, parseAmount } from '@/finance/money';
import type { Account, Currency } from '@/finance/types';
import { useSave } from '@/finance/useSave';
import { Sheet } from '@/ui/Sheet';

type Props = { account: Account; currency: Currency; onClose: () => void };

/** A new balance as of now, for one currency of an account. */
export function BalanceSheet({ account, currency, onClose }: Props) {
  const { balances } = useFinance();
  // The one shown when the sheet opened; empty if none was ever written.
  const [amount, setAmount] = useState(() => {
    const found = balances.find((b) => b.accountId === account.id && b.currency === currency);
    return found ? amountText(found.balance) : '';
  });
  const [problem, setProblem] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const { busy, error, setError, save } = useSave();

  function submit(event: FormEvent) {
    event.preventDefault();
    const value = parseAmount(amount, { negative: true, currency });
    setProblem(value === null ? AMOUNT_PROBLEM : '');
    if (value === null) {
      setError('');
      field.current!.focus();
      return;
    }
    void save((api) => api.setBalance(account.id, currency, value), onClose);
  }

  const flip = () => setAmount((typed) => (/^\s*[-−]/.test(typed) ? typed.replace(/^\s*[-−]\s*/, '') : `−${typed}`));

  return (
    <Sheet title={account.name} busy={busy} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <AmountField
          label={account.kind === 'credit' ? 'Lo que debes ahora' : 'Lo que tienes ahora'}
          currency={currency}
          value={amount}
          onChange={setAmount}
          problem={problem}
          ref={field}
        />
        {/* The decimal keyboard of a phone has no minus. */}
        <button className="link sign" type="button" onClick={flip}>
          Cambiar el signo
        </button>
        <ErrorText>{error}</ErrorText>
        <SaveButton busy={busy}>Guardar</SaveButton>
      </form>
    </Sheet>
  );
}
