import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useFinance } from '@/finance/FinanceProvider';
import { ErrorText } from '@/finance/fields';
import { formatMoney } from '@/finance/money';
import { addMonths, currentMonth, daysLeft, monthName } from '@/finance/months';
import { BudgetSheet } from '@/finance/sheets/BudgetSheet';
import type { CategoryMonth, MonthSummary } from '@/finance/types';
import { useSave } from '@/finance/useSave';
import { Screen } from '@/screens/Screen';
import { iconName } from '@/ui/iconName';
import { Icon } from '@/ui/icons';

type Editing = { category: CategoryMonth & { id: string }; month: string };

export function HomeScreen() {
  const { categories } = useFinance();

  return <Screen title="Inicio">{categories.length === 0 ? <Start /> : <Month />}</Screen>;
}

function Start() {
  const { busy, error, save } = useSave();

  return (
    <div className="card stack">
      <p>Empieza con categorías comunes, como comida y transporte; luego puedes cambiarlas.</p>
      <ErrorText>{error}</ErrorText>
      <button className="button large" type="button" disabled={busy} onClick={() => void save((api) => api.start())}>
        {busy ? 'Guardando' : 'Empezar'}
      </button>
    </div>
  );
}

function Month() {
  const { month, summary } = useFinance();
  const [editing, setEditing] = useState<Editing | null>(null);
  const { held, missingRate } = summary;

  return (
    <>
      <MonthNav />
      <Figure month={month} summary={summary} />
      {missingRate && (
        <div className="card home-notice">
          <p>Hay montos en dólares sin contar.</p>
          <Link className="link" to="/ajustes">
            Escribe la tasa del dólar
          </Link>
        </div>
      )}
      {held > 0 && (
        <p className="card home-notice">
          {held} {held === 1 ? 'movimiento' : 'movimientos'} sin contar
        </p>
      )}
      {summary.categories.length > 0 && (
        <ul className="budgets">
          {summary.categories.map((category) => (
            <li key={category.id ?? 'none'}>
              <Budget category={category} onEdit={(chosen) => setEditing({ category: chosen, month })} />
            </li>
          ))}
        </ul>
      )}
      {editing && <BudgetSheet {...editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function MonthNav() {
  const { month, setMonth } = useFinance();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const last = month >= currentMonth();

  // Reaching the current month disables "next": the focus it may have goes to the other button.
  useLayoutEffect(() => {
    if (last && document.activeElement === next.current) previous.current!.focus();
  }, [last]);

  async function go(step: number) {
    // Not `disabled`, which would drop the keyboard focus.
    if (loading) return;
    setLoading(true);
    setError('');
    const result = await setMonth(addMonths(month, step));
    setLoading(false);
    if (!result.ok) setError(result.message);
  }

  return (
    <>
      <div className="months">
        <button
          ref={previous}
          type="button"
          aria-label="Mes anterior"
          aria-disabled={loading || undefined}
          onClick={() => void go(-1)}
        >
          <Icon name="navAnterior" />
        </button>
        <h2 aria-live="polite">{monthName(month)}</h2>
        <button
          ref={next}
          type="button"
          aria-label="Mes siguiente"
          aria-disabled={loading || undefined}
          disabled={last}
          onClick={() => void go(1)}
        >
          <Icon name="navSiguiente" />
        </button>
      </div>
      <ErrorText>{error}</ErrorText>
    </>
  );
}

/** The large number: what is left of the month, or what was spent when nothing was budgeted. */
function Figure({ month, summary }: { month: string; summary: MonthSummary }) {
  const { budget, spent, left } = summary;
  const days = daysLeft(month);
  const current = days !== null;

  const [words, amount] =
    budget === 0
      ? [current ? 'Llevas gastado' : 'Gastaste', spent]
      : left < 0
        ? ['Te pasaste por', -left]
        : [current ? 'Te quedan' : 'Te quedaron', left];
  const figure = formatMoney(amount);

  return (
    <section className="card figure">
      <p>
        <span>{words}</span> <strong className={figure.length > 17 ? 'long' : undefined}>{figure}</strong>
      </p>
      <p className="muted">
        {budget === 0
          ? 'Ponle un presupuesto a cada categoría para ver cuánto te queda.'
          : `de ${formatMoney(budget)}${current ? ` · ${days} ${days === 1 ? 'día' : 'días'}` : ''}`}
      </p>
    </section>
  );
}

function Budget({ category, onEdit }: { category: CategoryMonth; onEdit: (category: Editing['category']) => void }) {
  const { id, name, icon, archived, budget, spent } = category;
  const spentText = formatMoney(spent);
  const budgetText = budget > 0 ? formatMoney(budget) : '';
  // Only to show: the database gives no difference per category.
  const excess = budget > 0 && spent > budget ? `te pasaste por ${formatMoney(spent - budget)}` : '';
  // What has no category cannot be given a budget, so there is none to speak of.
  const without = id !== null && !budgetText;

  const content = (
    <>
      <span className="badge" aria-hidden="true">
        <Icon name={iconName(icon)} />
      </span>
      <span className="budget-body">
        <span className="name">{name}</span>
        {archived && <span className="muted">archivada</span>}
        <span className="amounts">
          <span>{spentText}</span>
          {budgetText && (
            <>
              {' '}
              <span>de {budgetText}</span>
            </>
          )}
          {without && ' · sin presupuesto'}
        </span>
        {budgetText && (
          <span className="bar" aria-hidden="true">
            <span style={{ width: `${Math.min(100, Math.max(0, (spent / budget) * 100))}%` }} />
          </span>
        )}
        {excess && <span className="excess">{excess.charAt(0).toUpperCase() + excess.slice(1)}</span>}
      </span>
    </>
  );

  if (id === null || archived) return <div className="budget">{content}</div>;

  const label = [
    `${name}: ${spentText}`,
    budgetText ? ` de ${budgetText}` : ', sin presupuesto',
    excess && `, ${excess}`,
  ].join('');

  return (
    <button className="budget" type="button" aria-label={label} onClick={() => onEdit({ ...category, id })}>
      {content}
    </button>
  );
}
