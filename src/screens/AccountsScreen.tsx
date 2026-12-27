import { useState } from 'react';
import { Link } from 'react-router';
import { useFinance } from '@/finance/FinanceProvider';
import { kindOf } from '@/finance/kinds';
import { formatMoney } from '@/finance/money';
import { AccountSheet } from '@/finance/sheets/AccountSheet';
import { BalanceSheet } from '@/finance/sheets/BalanceSheet';
import type { Account, Currency } from '@/finance/types';
import { Screen } from '@/screens/Screen';
import { Icon } from '@/ui/icons';

/** One sheet at a time: it is closed before another is opened. */
type Open = { account?: Account; currency?: Currency };

const GROUPS: { title: string; has: (account: Account) => boolean }[] = [
  { title: 'Tarjetas', has: (a) => !a.archived && a.kind === 'credit' },
  { title: 'Cuentas', has: (a) => !a.archived && a.kind !== 'credit' },
  { title: 'Archivadas', has: (a) => a.archived },
];

export function AccountsScreen() {
  const { accounts } = useFinance();
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);

  const add = (
    <button className="button large" type="button" onClick={() => setOpen({})}>
      Añadir cuenta
    </button>
  );

  return (
    <Screen title="Cuentas">
      {accounts.length === 0 ? (
        <div className="card stack">
          <p>Anota tus tarjetas y cuentas para ver sus saldos.</p>
          {add}
        </div>
      ) : (
        <>
          {GROUPS.map(({ title, has }) => {
            const found = accounts.filter(has);
            if (found.length === 0) return null;
            return (
              <section key={title}>
                <h2 className="group">{title}</h2>
                <ul className="accounts" aria-label={title}>
                  {found.map((account) => (
                    <li key={account.id} className="card">
                      <AccountCard
                        account={account}
                        onEdit={() => setOpen({ account })}
                        onBalance={(currency) => setOpen({ account, currency })}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          <div className="add">{add}</div>
        </>
      )}
      {open &&
        (open.account && open.currency ? (
          <BalanceSheet account={open.account} currency={open.currency} onClose={close} />
        ) : (
          <AccountSheet account={open.account} onClose={close} />
        ))}
    </Screen>
  );
}

type CardProps = { account: Account; onEdit: () => void; onBalance: (currency: Currency) => void };

function AccountCard({ account, onEdit, onBalance }: CardProps) {
  const { name, bank, kind, endings, hasUsdLine, closingDay, paymentDay } = account;
  const days = [closingDay && `Corte: día ${closingDay}`, paymentDay && `Pago: día ${paymentDay}`].filter(Boolean);

  return (
    <>
      <div className="account-head">
        <span className="badge" aria-hidden="true">
          <Icon name={kindOf(kind).icon} />
        </span>
        <div className="what">
          <h3 className="name">{name}</h3>
          {bank && <small>{bank}</small>}
          {endings.length > 0 && <small>{endings.map((ending) => `···${ending}`).join(' · ')}</small>}
        </div>
        <button className="link" type="button" aria-label={`Editar ${name}`} onClick={onEdit}>
          Editar
        </button>
      </div>
      <Balance account={account} currency="DOP" onCorrect={() => onBalance('DOP')} />
      {hasUsdLine && <Balance account={account} currency="USD" onCorrect={() => onBalance('USD')} />}
      {days.length > 0 && <p className="muted">{days.join(' · ')}</p>}
    </>
  );
}

/** One currency of an account. Each stands alone: nothing is added up. */
function Balance({ account, currency, onCorrect }: { account: Account; currency: Currency; onCorrect: () => void }) {
  const { balances } = useFinance();
  const found = balances.find((b) => b.accountId === account.id && b.currency === currency);
  const card = account.kind === 'credit';
  const limit = currency === 'DOP' ? account.limitDop : account.limitUsd;
  const inCurrency = account.hasUsdLine ? (currency === 'DOP' ? ' en pesos' : ' en dólares') : '';
  const money = (value: number) => <span className="amount-text">{formatMoney(value, currency)}</span>;

  return (
    <div className="balance">
      <p className="balance-label muted">
        {card ? 'Lo que debes' : 'Lo que tienes'}
        {inCurrency}
      </p>
      {/* The label has its own line, so its length does not move the button. */}
      <p className="balance-amount">
        {found ? <strong>{formatMoney(found.balance, currency)}</strong> : 'Sin saldo anotado'}
      </p>
      <button
        className="link"
        type="button"
        aria-label={`Corregir saldo${inCurrency} de ${account.name}`}
        onClick={onCorrect}
      >
        Corregir saldo
      </button>
      {limit !== null && (
        <p className="limit muted">
          {found ? (
            <>
              Límite usado: {money(found.balance)} de {money(limit)}
            </>
          ) : (
            <>Límite: {money(limit)}</>
          )}
        </p>
      )}
      {found?.missingRate && (
        <p className="missing">
          Hay dólares sin contar.{' '}
          <Link className="link" to="/ajustes">
            Escribe la tasa del dólar
          </Link>
        </p>
      )}
    </div>
  );
}
