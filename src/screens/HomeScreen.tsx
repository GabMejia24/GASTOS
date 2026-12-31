import { Link } from 'react-router';
import { categoryPath } from '@/charts/categoryPath';
import { BudgetBar } from '@/finance/BudgetBar';
import { useFinance } from '@/finance/FinanceProvider';
import { MailNotice } from '@/finance/MailNotice';
import { MissingRate } from '@/finance/MissingRate';
import { formatMoney } from '@/finance/money';
import { MonthNav } from '@/finance/MonthNav';
import { daysLeft } from '@/finance/months';
import type { CategoryMonth, MonthSummary } from '@/finance/types';
import { Start } from '@/finance/Start';
import { useRead } from '@/finance/useRead';
import { Screen } from '@/screens/Screen';
import { iconName } from '@/ui/iconName';
import { Icon } from '@/ui/icons';

export function HomeScreen() {
  const { categories } = useFinance();

  return <Screen title="Inicio">{categories.length === 0 ? <Start /> : <Month />}</Screen>;
}

function Month() {
  const { month, summary } = useFinance();
  const { held, missingRate } = summary;

  return (
    <>
      <MonthNav />
      <Figure month={month} summary={summary} />
      <MailNotice />
      {missingRate && <MissingRate />}
      {held > 0 && <Uncounted month={month} held={held} />}
      {summary.categories.length > 0 && (
        <ul className="budgets">
          {summary.categories.map((category) => (
            <li key={category.id ?? 'none'}>
              <Budget category={category} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * What is not being counted. One without a category has no row below unless something counted
 * shares its lack, so it is reached from here.
 */
function Uncounted({ month, held }: { month: string; held: number }) {
  const read = useRead(`movements|${month}|null`, (api) => api.categoryMovements(month, null), { keep: true });
  // Left out only when it is known that there is nothing there.
  const link = read.status === 'failed' || read.stale || (read.data?.length ?? 0) > 0;

  return (
    <p className="card home-notice">
      {held} {held === 1 ? 'movimiento' : 'movimientos'} sin contar
      {link && (
        <>
          {' '}
          <Link className="link" to={categoryPath(null)}>
            Ver los que no tienen categoría
          </Link>
        </>
      )}
    </p>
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

function Budget({ category }: { category: CategoryMonth }) {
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
        {budgetText && <BudgetBar spent={spent} budget={budget} />}
        {excess && <span className="excess">{excess.charAt(0).toUpperCase() + excess.slice(1)}</span>}
      </span>
    </>
  );

  const label = [
    `${name}: ${spentText}`,
    budgetText ? ` de ${budgetText}` : without ? ', sin presupuesto' : '',
    excess && `, ${excess}`,
    archived ? ', archivada' : '',
  ].join('');

  return (
    <Link className="budget" to={categoryPath(id)} aria-label={label}>
      {content}
    </Link>
  );
}
