import { type FormEvent, useRef, useState } from 'react';
import { useFinance } from '@/finance/FinanceProvider';
import { AmountField, ErrorText, SaveButton } from '@/finance/fields';
import { AMOUNT_PROBLEM, amountText, parseAmount } from '@/finance/money';
import type { Account, Currency } from '@/finance/types';
import { useUnchanged } from '@/finance/useUnchanged';
import { useSave } from '@/finance/useSave';
import { Sheet } from '@/ui/Sheet';

type Props = { account: Account; currency: Currency; onClose: () => void };

const LEADING_MINUS = /^(\s*)[-−]/;
const AFTER_SYMBOL_MINUS = /^(\s*(?:RD|US)\$\s*)[-−]/;

/** A new balance as of now, for one currency of an account. */
export function BalanceSheet({ account, currency, onClose }: Props) {
  const finance = useFinance();
  const { balances } = finance;
  // The one shown when the sheet opened; empty if none was ever written.
  const [amount, setAmount] = useState(() => {
    const found = balances.find((b) => b.accountId === account.id && b.currency === currency);
    return found ? amountText(found.balance) : '';
  });
  const [problem, setProblem] = useState('');
  /** Said to screen readers when the button changes the field, which they do not notice by themselves. */
  const [announced, setAnnounced] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const { busy, error, setError, save } = useSave();
  const unchanged = useUnchanged(
    finance,
    finance.current,
    (data) => data.balances.find((b) => b.accountId === account.id && b.currency === currency) ?? null,
    'Este saldo cambió mientras lo editabas. Ciérralo y ábrelo de nuevo.',
  );

  function submit(event: FormEvent) {
    event.preventDefault();
    const value = parseAmount(amount, { negative: true, currency });
    setProblem(value === null ? AMOUNT_PROBLEM : '');
    if (value === null) {
      setError('');
      field.current!.focus();
      return;
    }
    void save((api) => api.setBalance(account.id, currency, value), onClose, unchanged);
  }

  function type(typed: string) {
    setAmount(typed);
    setAnnounced('');
  }

  // A minus may come first or right after the currency symbol; any other minus is left for the parser to refuse.
  function flip() {
    const next = LEADING_MINUS.test(amount)
      ? amount.replace(LEADING_MINUS, '$1')
      : AFTER_SYMBOL_MINUS.test(amount)
        ? amount.replace(AFTER_SYMBOL_MINUS, '$1')
        : `−${amount}`;
    setAmount(next);
    setAnnounced(`Ahora dice ${next}`);
  }

  return (
    <Sheet title={account.name} busy={busy} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <AmountField
          label={account.kind === 'credit' ? 'Lo que debes ahora' : 'Lo que tienes ahora'}
          currency={currency}
          value={amount}
          onChange={type}
          problem={problem}
          ref={field}
        />
        <p className="muted hint">
          {account.kind === 'credit' ? 'Con signo menos, el banco te debe a ti.' : 'Con signo menos, es lo que debes.'}
        </p>
        {/* The decimal keyboard of a phone has no minus. */}
        <button className="link sign" type="button" disabled={busy} onClick={flip}>
          Cambiar el signo
        </button>
        <p className="sr-only" role="status">
          {announced}
        </p>
        <ErrorText>{error}</ErrorText>
        <SaveButton busy={busy}>Guardar</SaveButton>
      </form>
    </Sheet>
  );
}
