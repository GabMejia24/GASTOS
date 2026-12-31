import { type FormEvent, type ReactNode, useId, useRef, useState } from 'react';
import { useFinance } from '@/finance/FinanceProvider';
import { ErrorText, SaveButton } from '@/finance/fields';
import { formatMoney, formatRate } from '@/finance/money';
import { fullDate, timeOf } from '@/finance/months';
import { ruleText } from '@/finance/text';
import type { Account, CategoryMovement, MovementType } from '@/finance/types';
import { type Answer, useRead } from '@/finance/useRead';
import { useSave } from '@/finance/useSave';
import { useUnchanged } from '@/finance/useUnchanged';
import { Sheet } from '@/ui/Sheet';

const TYPES: Record<MovementType, string> = { expense: 'Gasto', refund: 'Devolución', debt_payment: 'Pago de deuda' };
const SOURCES: Record<CategoryMovement['source'], string> = {
  email: 'Leído del correo',
  manual: 'Anotado a mano',
  fixed: 'Cobro fijo',
};
const NO_RATE = 'Falta la tasa del dólar';
/** Why the database asks to look at a movement. */
const REASONS: Record<string, string> = {
  category: 'Ninguna regla reconoció el comercio.',
  refund: 'No se encontró la compra de esta devolución, ni una regla para el comercio.',
  unknown_destination: 'No se sabe si el dinero fue a una cuenta tuya.',
  unknown_ending: 'No se reconoció en cuál de tus cuentas fue.',
  high_amount: 'Es un monto alto.',
  duplicate: 'Puede estar repetido: se parece a otro ya guardado.',
};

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

type Props = {
  movement: CategoryMovement;
  /** The category it is listed in; null for none. */
  categoryId: string | null;
  /** The list it was opened from, and as it is now. */
  movements: CategoryMovement[];
  current: () => Promise<Answer<CategoryMovement[]> | null>;
  /** It was saved in another category, so it is leaving the list. */
  onMoved: () => void;
  onClose: () => void;
};

/** A reason in words. One held for its account alone says so: a repeat is held whatever its account. */
function reasonText(reason: string, held: boolean, all: string[]) {
  const text = REASONS[reason] ?? 'Conviene revisarlo.';
  if (reason !== 'unknown_ending' || !held || all.includes('duplicate')) return text;
  return `${text.slice(0, -1)}, así que no se cuenta.`;
}

/** Everything known of one movement. Only its category can be changed. */
export function MovementSheet({ movement, categoryId, movements, current, onMoved, onClose }: Props) {
  const { accounts, categories, month: onScreen } = useFinance();
  const { id, merchant, occurredOn, occurredAt, type, currency, usdRate, ownPercent, accountId } = movement;
  const { original, pesos, own, uncounted } = shownAmounts(movement);
  const account = accounts.find((a) => a.id === accountId);
  const month = `${occurredOn.slice(0, 7)}-01`;
  const reviews = useRead(`reviews|${month}|${categoryId}`, (api) => api.movementReviews(month, categoryId));
  const reasons = reviews.data?.find((found) => found.id === id)?.review ?? [];

  const [chosen, setChosen] = useState(categoryId ?? '');
  /** Off on every opening. */
  const [always, setAlways] = useState(false);
  const choice = useRef<HTMLSelectElement>(null);
  const hint = useId();
  const { busy, error, setError, save } = useSave();
  const unchanged = useUnchanged(
    movements,
    current,
    (list) => {
      const found = list.find((m) => m.id === id);
      if (found) return found.merchant;
      // Only the month on screen is read: from another one nothing can be told.
      return onScreen === month ? null : undefined;
    },
    'Este gasto cambió mientras lo editabas. Ciérralo y ábrelo de nuevo.',
  );
  // Archived, so not to be chosen anew, but still what the movement has or what was chosen before
  // it was archived elsewhere: without it the list would show another one than the one held.
  const gone = categories.filter((c) => c.archived && (c.id === categoryId || c.id === chosen));
  const active = categories.filter((c) => !c.archived);

  function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    const category = categories.find((c) => c.id === chosen);
    if (!category || category.archived) {
      setError(category ? 'Esta categoría está archivada. Elige otra.' : 'Elige una categoría.');
      choice.current!.focus();
      return;
    }
    void save(
      (api) => api.setMovementCategory(id, chosen, always),
      () => {
        if (chosen !== categoryId) onMoved();
        onClose();
      },
      unchanged,
    );
  }

  return (
    <Sheet title={merchant || 'Sin nombre'} busy={busy} onClose={onClose}>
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
        {reasons.length > 0 && (
          <Detail term="Para revisar">
            {reasons.map((reason) => (
              <span key={reason}>{reasonText(reason, movement.held, reasons)}</span>
            ))}
          </Detail>
        )}
        <Detail term="Origen">{SOURCES[movement.source]}</Detail>
        {movement.note && <Detail term="Nota">{movement.note}</Detail>}
      </dl>
      {movement.estimated && <p className="note">Monto estimado</p>}
      {reviews.status === 'failed' && <p className="note">No se pudo comprobar si hay algo que revisar.</p>}
      <form className="stack" onSubmit={submit}>
        <label className="field">
          <span>Categoría</span>
          <select ref={choice} value={chosen} onChange={(event) => setChosen(event.target.value)}>
            {/* What it has now and cannot be chosen: none, or one since archived. */}
            {categoryId === null && (
              <option value="" disabled>
                Sin categoría
              </option>
            )}
            {gone.map((c) => (
              <option key={c.id} value={c.id} disabled>
                {c.name} (archivada)
              </option>
            ))}
            {active.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        {merchant.trim() && (
          <>
            <label className="check">
              <input
                type="checkbox"
                checked={always}
                aria-describedby={hint}
                onChange={(event) => setAlways(event.target.checked)}
              />
              Usar siempre para este comercio
            </label>
            <p id={hint} className="muted hint">
              Los próximos gastos cuyo comercio contenga «{ruleText(merchant)}» irán a la categoría elegida. Los ya
              guardados no cambian.
            </p>
          </>
        )}
        <ErrorText>{error}</ErrorText>
        <SaveButton busy={busy}>Guardar</SaveButton>
      </form>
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
