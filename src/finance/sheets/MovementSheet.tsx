import type { ReactNode } from 'react';
import { useFinance } from '@/finance/FinanceProvider';
import { formatMoney, formatRate } from '@/finance/money';
import { fullDate, timeOf } from '@/finance/months';
import type { Account, CategoryMovement, MovementType } from '@/finance/types';
import { Sheet } from '@/ui/Sheet';

const TYPES: Record<MovementType, string> = { expense: 'Gasto', refund: 'Devolución', debt_payment: 'Pago de deuda' };
const SOURCES: Record<CategoryMovement['source'], string> = {
  email: 'Leído del correo',
  manual: 'Anotado a mano',
  fixed: 'Cobro fijo',
};
const NO_RATE = 'Falta la tasa del dólar';

export function accountName(accounts: Account[], id: string | null): string {
  if (id === null) return 'Sin cuenta';
  return accounts.find((a) => a.id === id)?.name ?? 'Cuenta desconocida';
}

/**
 * The amounts of a movement as written, with a minus for a refund. Nothing is calculated:
 * `pesos` and `own` are missing without a rate, and `uncounted` says why it does not count.
 */
export function shownAmounts({ type, amount, currency, pesos, ownPesos, held }: CategoryMovement) {
  const sign = type === 'refund' ? -1 : 1;
  const reasons = [held && 'Retenido', ownPesos === null && NO_RATE].filter(Boolean);
  return {
    original: formatMoney(sign * amount, currency),
    pesos: pesos === null ? null : formatMoney(sign * pesos),
    // It comes with its sign already.
    own: ownPesos === null ? null : formatMoney(ownPesos),
    uncounted: reasons.join(' · '),
  };
}

/** Everything known of one movement. It only shows. */
export function MovementSheet({ movement, onClose }: { movement: CategoryMovement; onClose: () => void }) {
  const { accounts } = useFinance();
  const { merchant, occurredOn, occurredAt, type, currency, usdRate, ownPercent, accountId } = movement;
  const { original, pesos, own, uncounted } = shownAmounts(movement);
  const account = accounts.find((a) => a.id === accountId);

  return (
    <Sheet title={merchant || 'Sin nombre'} onClose={onClose}>
      <dl className="card details">
        <Detail term="Fecha">{fullDate(occurredOn)}</Detail>
        <Detail term="Hora">{occurredAt ? timeOf(occurredAt) : 'Hora desconocida'}</Detail>
        <Detail term="Cuenta">
          {accountName(accounts, accountId)}
          {account?.bank && <span>{account.bank}</span>}
          {account && account.endings.length > 0 && (
            <span>{account.endings.map((ending) => `···${ending}`).join(' · ')}</span>
          )}
        </Detail>
        <Detail term="Tipo">{TYPES[type]}</Detail>
        <Detail term="Monto original">{original}</Detail>
        {currency === 'USD' && <Detail term="Tasa usada">{usdRate === null ? NO_RATE : formatRate(usdRate)}</Detail>}
        <Detail term="Monto en pesos">{pesos ?? NO_RATE}</Detail>
        {ownPercent !== 100 && <Detail term={`Tu parte (${ownPercent} %)`}>{own ?? NO_RATE}</Detail>}
        {uncounted && <Detail term="Sin contar">{uncounted}</Detail>}
        <Detail term="Origen">{SOURCES[movement.source]}</Detail>
        {movement.note && <Detail term="Nota">{movement.note}</Detail>}
      </dl>
      {movement.estimated && <p className="note">Monto estimado</p>}
    </Sheet>
  );
}

function Detail({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div>
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}
