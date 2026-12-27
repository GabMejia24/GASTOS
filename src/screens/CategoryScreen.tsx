import { useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router';
import { BudgetBar } from '@/finance/BudgetBar';
import { useFinance } from '@/finance/FinanceProvider';
import { LIST_FAILED, LIST_STALE } from '@/finance/messages';
import { formatMoney } from '@/finance/money';
import { MonthNav } from '@/finance/MonthNav';
import { dayName, daysLeft, timeOf } from '@/finance/months';
import { BudgetSheet } from '@/finance/sheets/BudgetSheet';
import { accountName, MovementSheet, shownAmounts } from '@/finance/sheets/MovementSheet';
import type { CategoryMonth, CategoryMovement } from '@/finance/types';
import { Updating } from '@/finance/Updating';
import { useRead } from '@/finance/useRead';
import { Screen } from '@/screens/Screen';
import { Icon } from '@/ui/icons';

const NONE = 'sin-categoria';

export function CategoryScreen() {
  const { id } = useParams();
  const { categories } = useFinance();

  // This is only reached with the data read, so an id that is not there does not exist.
  if (id !== NONE && !categories.some((c) => c.id === id)) return <Navigate to="/" replace />;
  // Keyed, so nothing of one category stays under the name of another.
  return <Spending key={id} categoryId={id === NONE ? null : id!} />;
}

function Spending({ categoryId }: { categoryId: string | null }) {
  const { month, summary, categories } = useFinance();
  const known = categories.find((c) => c.id === categoryId);
  // The summary leaves out an archived category with nothing this month.
  const figures: CategoryMonth = summary.categories.find((c) => c.id === categoryId) ?? {
    id: categoryId,
    name: known?.name ?? 'Sin categoría',
    icon: known?.icon ?? 'estrella',
    archived: known?.archived ?? false,
    budget: 0,
    spent: 0,
  };
  const { name } = figures;

  return (
    <>
      <Link className="link back" to="/">
        <Icon name="navAnterior" />
        Inicio
      </Link>
      <Screen title={name} heading={<span className="name">{name}</span>}>
        {figures.archived && <p className="muted">archivada</p>}
        <MonthNav />
        <Figures month={month} figures={figures} />
        <List month={month} categoryId={categoryId} name={name} />
      </Screen>
    </>
  );
}

/** What the summary says of the category: nothing here is added up from the list. */
function Figures({ month, figures }: { month: string; figures: CategoryMonth }) {
  const { id, archived, budget, spent } = figures;
  /** The category and month the sheet was opened with: those are the ones saved. */
  const [editing, setEditing] = useState<{ category: CategoryMonth & { id: string }; month: string } | null>(null);
  const amount = formatMoney(spent);

  return (
    <>
      <section className="card figure">
        <p>
          <span>{daysLeft(month) !== null ? 'Llevas gastado' : 'Gastaste'}</span>{' '}
          <strong className={amount.length > 17 ? 'long' : undefined}>{amount}</strong>
        </p>
        {id !== null && <p className="muted">{budget > 0 ? `de ${formatMoney(budget)}` : 'Sin presupuesto'}</p>}
        {budget > 0 && <BudgetBar spent={spent} budget={budget} />}
        {budget > 0 && spent > budget && <p className="excess">Te pasaste por {formatMoney(spent - budget)}</p>}
        {id !== null && !archived && (
          <button
            className="button secondary"
            type="button"
            onClick={() => setEditing({ category: { ...figures, id }, month })}
          >
            Cambiar presupuesto
          </button>
        )}
      </section>
      {editing && <BudgetSheet {...editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function List({ month, categoryId, name }: { month: string; categoryId: string | null; name: string }) {
  // While everything is old the app already says so, with its own way to try again.
  const { stale: allStale } = useFinance();
  const { status, data, stale, updating, retry } = useRead(`movements|${month}|${categoryId}`, (api) =>
    api.categoryMovements(month, categoryId),
  );
  /** The movement of the open sheet, as last read: it outlives a list that no longer has it. */
  const [open, setOpen] = useState<CategoryMovement | null>(null);
  const fresh = data?.find((movement) => movement.id === open?.id);
  if (fresh && fresh !== open) setOpen(fresh);
  const region = useRef<HTMLElement>(null);

  // The button goes away with the answer, so the focus moves to the list first.
  function again() {
    region.current!.focus({ preventScroll: true });
    retry();
  }
  const retryButton = (
    <button className="link" type="button" onClick={again}>
      Volver a intentar
    </button>
  );

  return (
    <section ref={region} className="list" aria-label="Gastos" tabIndex={-1}>
      <Updating on={updating} />
      {status === 'loading' && (
        <p className="card muted" role="status">
          Cargando gastos
        </p>
      )}
      {status === 'failed' && (
        <div className="card list-notice">
          <p role="alert">{LIST_FAILED}</p>
          {retryButton}
        </div>
      )}
      {stale && !allStale && (
        <div className="card list-notice">
          <p role="alert">{LIST_STALE}</p>
          {retryButton}
        </div>
      )}
      {data &&
        (data.length === 0 ? (
          <p className="card">Este mes no hay gastos en {name}.</p>
        ) : (
          byDay(data).map(([day, movements]) => (
            <div key={day}>
              <h2 className="group">{dayName(day)}</h2>
              <ul className="movements" aria-label={dayName(day)}>
                {movements.map((movement) => (
                  <li key={movement.id}>
                    <Movement movement={movement} onOpen={() => setOpen(movement)} />
                  </li>
                ))}
              </ul>
            </div>
          ))
        ))}
      {open && <MovementSheet movement={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** They come newest first, so those of a day are already together. */
function byDay(movements: CategoryMovement[]) {
  const days = new Map<string, CategoryMovement[]>();
  for (const movement of movements) {
    const day = days.get(movement.occurredOn);
    if (day) day.push(movement);
    else days.set(movement.occurredOn, [movement]);
  }
  return [...days];
}

function Movement({ movement, onOpen }: { movement: CategoryMovement; onOpen: () => void }) {
  const { accounts } = useFinance();
  const { merchant, occurredAt, type, ownPercent, currency } = movement;
  const { own, original, uncounted } = shownAmounts(movement);
  const where = [accountName(accounts, movement.accountId), occurredAt && timeOf(occurredAt)].filter(Boolean);

  return (
    <button className="movement" type="button" onClick={onOpen}>
      <span className="what">
        <span className="name">{merchant || 'Sin nombre'}</span> <small>{where.join(' · ')}</small>{' '}
        {type !== 'expense' && <small>{type === 'refund' ? 'Devolución' : 'Pago de deuda'}</small>}{' '}
        {ownPercent !== 100 && <small>Tu parte: {ownPercent} %</small>}{' '}
        {uncounted && <small className="uncounted">Sin contar: {uncounted.toLowerCase()}</small>}
      </span>{' '}
      <span className={uncounted ? 'sum muted' : 'sum'}>
        <span>{own ?? original}</span> {own && currency === 'USD' && <small>{original}</small>}
      </span>
    </button>
  );
}
