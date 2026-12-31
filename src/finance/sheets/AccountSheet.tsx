import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { useFinance } from '@/finance/FinanceProvider';
import { AmountField, DayField, ErrorText, Options, SaveButton, TextField } from '@/finance/fields';
import { KINDS, kindOf } from '@/finance/kinds';
import { AMOUNT_PROBLEM, amountText, formatMoney, parseAmount } from '@/finance/money';
import type { Account, AccountInput, AccountKind, Currency } from '@/finance/types';
import { readByMail } from '@/finance/text';
import { UNCHECKED, useUnchanged } from '@/finance/useUnchanged';
import { useSave } from '@/finance/useSave';
import { Sheet } from '@/ui/Sheet';

type Props = { account?: Account; onClose: () => void };

type Field = 'name' | 'endings' | 'limitDop' | 'limitUsd';

export function AccountSheet({ account, onClose }: Props) {
  const finance = useFinance();
  const { accounts, balances } = finance;
  /** The account as it is now; `account` is the one the form was filled from. */
  const live = accounts.find((a) => a.id === account?.id);
  const changedMessage = 'Esta cuenta cambió mientras la editabas. Ciérrala y ábrela de nuevo.';
  const unchanged = useUnchanged(
    finance,
    finance.current,
    (data) => data.accounts.find((a) => a.id === account?.id) ?? null,
    changedMessage,
  );
  const [name, setName] = useState(account?.name ?? '');
  const [bank, setBank] = useState(account?.bank ?? '');
  const [kind, setKind] = useState<AccountKind>(account?.kind ?? 'debit');
  const [endings, setEndings] = useState(account?.endings.join(', ') ?? '');
  const [hasUsdLine, setHasUsdLine] = useState(account?.hasUsdLine ?? false);
  const [limitDop, setLimitDop] = useState(() => limitText(account?.limitDop));
  const [limitUsd, setLimitUsd] = useState(() => limitText(account?.limitUsd));
  const [closingDay, setClosingDay] = useState(String(account?.closingDay ?? ''));
  const [paymentDay, setPaymentDay] = useState(String(account?.paymentDay ?? ''));
  const [problem, setProblem] = useState<{ field: Field; message: string } | null>(null);
  /** Waiting for the user to accept that the dollar line goes with its balance. */
  const [warned, setWarned] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  const endingsField = useRef<HTMLInputElement>(null);
  const limitDopField = useRef<HTMLInputElement>(null);
  const limitUsdField = useRef<HTMLInputElement>(null);
  const warning = useRef<HTMLDivElement>(null);
  const unsaved = useId();
  const { busy, error, setError, save } = useSave();

  const unread = endings.trim() !== '' && !readByMail(bank);
  const card = kind === 'credit';
  const dollars = card && hasUsdLine;
  const usdBalance = balances.find((b) => b.accountId === account?.id && b.currency === 'USD')?.balance ?? 0;
  // Archiving closes the sheet, so it waits until nothing typed would be lost.
  const edited =
    account !== undefined &&
    (name !== account.name ||
      bank !== account.bank ||
      endings !== account.endings.join(', ') ||
      hasUsdLine !== account.hasUsdLine ||
      limitDop !== limitText(account.limitDop) ||
      limitUsd !== limitText(account.limitUsd) ||
      closingDay !== String(account.closingDay ?? '') ||
      paymentDay !== String(account.paymentDay ?? ''));
  /** Only an existing card has dollar movements that a change of line would count differently. */
  const lineChanged = account?.kind === 'credit' && hasUsdLine !== account.hasUsdLine;
  const problemOf = (field: Field) => (problem?.field === field ? problem.message : '');

  useEffect(() => {
    if (warned) warning.current!.focus();
  }, [warned]);

  /** What to send, or null after saying why it cannot be. */
  function read(): AccountInput | null {
    setError('');
    setProblem(null);
    const fail = (field: Field, message: string) => {
      const refs = { name: nameField, endings: endingsField, limitDop: limitDopField, limitUsd: limitUsdField };
      setProblem({ field, message });
      refs[field].current!.focus();
      return null;
    };
    if (!name.trim()) return fail('name', 'Escribe un nombre.');
    const list = endings.split(/[\s,]+/).filter(Boolean);
    if (!list.every((ending) => /^\d{4}$/.test(ending))) return fail('endings', 'Cada terminación tiene 4 dígitos.');
    if (new Set(list).size < list.length) return fail('endings', 'Hay una terminación repetida.');
    const dop = card ? readLimit(limitDop, 'DOP') : null;
    if (dop === undefined) return fail('limitDop', AMOUNT_PROBLEM);
    const usd = dollars ? readLimit(limitUsd, 'USD') : null;
    if (usd === undefined) return fail('limitUsd', AMOUNT_PROBLEM);
    return {
      id: account?.id ?? null,
      name,
      bank,
      kind,
      endings: list,
      hasUsdLine: dollars,
      limitDop: dop,
      limitUsd: usd,
      closingDay: card && closingDay ? Number(closingDay) : null,
      paymentDay: card && paymentDay ? Number(paymentDay) : null,
      // Not in the form: sent back as it was.
      note: account?.note ?? '',
    };
  }

  async function check(input: AccountInput) {
    let problem = await unchanged();
    // Removing the dollar line is accepted knowing its balance: that must still be the one.
    if (!problem && live?.hasUsdLine && !input.hasUsdLine) {
      const now = await finance.current();
      const owed = now?.data.balances.find((b) => b.accountId === account?.id && b.currency === 'USD')?.balance ?? 0;
      problem = !now ? UNCHECKED : owed !== usdBalance ? changedMessage : '';
    }
    if (problem) setWarned(false);
    return problem;
  }

  // A new account has nothing to write over.
  const send = (input: AccountInput) =>
    void save((api) => api.saveAccount(input), onClose, account && (() => check(input)));

  function submit(event: FormEvent) {
    event.preventDefault();
    const input = read();
    if (!input) return setWarned(false);
    // Only the warning's own button confirms: not Enter, nor a second tap on "Guardar".
    if (live?.hasUsdLine && !input.hasUsdLine && usdBalance !== 0) return setWarned(true);
    send(input);
  }

  function toggleDollars(checked: boolean) {
    setHasUsdLine(checked);
    setWarned(false);
  }

  return (
    <Sheet title={account?.name ?? 'Nueva cuenta'} busy={busy} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <TextField
          label="Nombre"
          value={name}
          onChange={setName}
          maxLength={40}
          problem={problemOf('name')}
          ref={nameField}
        />
        <TextField label="Banco" value={bank} onChange={setBank} maxLength={40} />
        {account ? (
          <p className="muted">Tipo: {kindOf(account.kind).label}</p>
        ) : (
          <>
            <Options label="Tipo" options={KINDS} value={kind} onChange={setKind} />
            <p className="muted hint">Después no se puede cambiar.</p>
          </>
        )}
        <TextField
          label="Terminaciones"
          value={endings}
          onChange={setEndings}
          placeholder="0042, 1234"
          problem={problemOf('endings')}
          ref={endingsField}
        />
        {unread && (
          <p className="muted hint">
            Los avisos de este banco no se leen del correo. La app lee los de Popular, Banesco y Santa Cruz.
          </p>
        )}
        {card && (
          <>
            <label className="check">
              <input type="checkbox" checked={hasUsdLine} onChange={(event) => toggleDollars(event.target.checked)} />
              Tiene línea en dólares
            </label>
            {lineChanged && !warned && (
              <p className="muted hint">
                {hasUsdLine
                  ? 'Las compras en dólares dejarán de contar en el saldo en pesos. Anota después el saldo en dólares.'
                  : 'El saldo en pesos puede cambiar. Revísalo después de guardar.'}
              </p>
            )}
            <AmountField
              label="Límite en pesos"
              currency="DOP"
              value={limitDop}
              onChange={setLimitDop}
              problem={problemOf('limitDop')}
              ref={limitDopField}
            />
            {hasUsdLine && (
              <AmountField
                label="Límite en dólares"
                currency="USD"
                value={limitUsd}
                onChange={setLimitUsd}
                problem={problemOf('limitUsd')}
                ref={limitUsdField}
              />
            )}
            <DayField label="Día de corte" value={closingDay} onChange={setClosingDay} />
            <DayField label="Día de pago" value={paymentDay} onChange={setPaymentDay} />
          </>
        )}
        <ErrorText>{error}</ErrorText>
        {warned ? (
          <>
            <div className="callout" role="alert" tabIndex={-1} ref={warning}>
              El saldo en dólares es {formatMoney(usdBalance, 'USD')}. Sin la línea dejará de mostrarse. El saldo en
              pesos puede cambiar, porque incluirá las compras en dólares hechas desde que lo anotaste. Revísalo después.
            </div>
            <button
              key="confirm"
              className="button large"
              type="button"
              disabled={busy}
              // Read again: the form may have changed since the warning.
              onClick={() => {
                const input = read();
                if (input) send(input);
              }}
            >
              {busy ? 'Guardando' : 'Quitar la línea y guardar'}
            </button>
            <button className="button secondary large" type="button" disabled={busy} onClick={() => toggleDollars(true)}>
              Conservar la línea
            </button>
          </>
        ) : (
          <SaveButton busy={busy}>Guardar</SaveButton>
        )}
        {account && (
          <>
            <button
              className="button secondary large"
              type="button"
              disabled={busy || edited}
              aria-describedby={edited ? unsaved : undefined}
              onClick={() => void save((api) => api.archiveAccount(account.id, !account.archived), onClose)}
            >
              {account.archived ? 'Recuperar cuenta' : 'Archivar cuenta'}
            </button>
            {edited && (
              <p id={unsaved} className="muted hint">
                Guarda o descarta los cambios antes de {account.archived ? 'recuperar' : 'archivar'}.
              </p>
            )}
          </>
        )}
      </form>
    </Sheet>
  );
}

const limitText = (limit: number | null | undefined) => (limit === null || limit === undefined ? '' : amountText(limit));

/** Null for an empty field, which is no limit; undefined when it cannot be read. */
function readLimit(text: string, currency: Currency): string | null | undefined {
  if (!text.trim()) return null;
  return parseAmount(text, { currency }) ?? undefined;
}
