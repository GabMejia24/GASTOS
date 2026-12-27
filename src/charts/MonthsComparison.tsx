import { Link } from 'react-router';
import { categoryPath } from '@/charts/categoryPath';
import { formatMoney } from '@/finance/money';
import { monthLength, monthWord } from '@/finance/months';
import type { MonthComparison } from '@/finance/types';

/** Each category in this month and in the previous one, on one scale for both. */
export function MonthsComparison({ data }: { data: MonthComparison }) {
  const { month, previous, throughDay, currentTotal, previousTotal, categories } = data;
  const now = monthWord(month);
  const before = monthWord(previous);
  // In a sentence an amount must not wrap between its currency and its number.
  const amount = formatMoney(currentTotal).replace(' ', '\u00a0');
  const other = formatMoney(previousTotal).replace(' ', '\u00a0');
  // On its last day the month in progress is compared whole.
  const partial = throughDay !== null && throughDay < monthLength(month);
  const sentence = partial
    ? `Hasta el día ${throughDay} llevas ${amount}; en ${before.toLowerCase()}, a esta altura, ${other}.`
    : `En ${now.toLowerCase()} gastaste ${amount}; en ${before.toLowerCase()}, ${other}.`;
  const rows = [...categories].sort((a, b) => b.current - a.current || b.previous - a.previous);
  const most = Math.max(...rows.map((c) => Math.max(c.current, c.previous)));

  const series = (name: string, value: number, kind: 'now' | 'before') => (
    <span className="series">
      <span className="amounts">
        {name}: <span>{formatMoney(value)}</span>
      </span>
      <span className="track" aria-hidden="true">
        {value > 0 && <span className={`fill ${kind}`} style={{ width: `${(value / most) * 100}%` }} />}
      </span>
    </span>
  );

  if (categories.length === 0) {
    const none = `no hay gastos contados en ${now.toLowerCase()} ni en ${before.toLowerCase()}.`;
    return <p>{partial ? `Hasta el día ${throughDay} ${none}` : `N${none.slice(1)}`}</p>;
  }

  return (
    <>
      <p>{sentence}</p>
      <ul className="legend" aria-label="Colores">
        <li>
          <span className="swatch now" aria-hidden="true" />
          {now}
        </li>
        <li>
          <span className="swatch before" aria-hidden="true" />
          {before}
        </li>
      </ul>
      <ul className="bars">
        {rows.map(({ id, name, current, previous }) => (
          <li key={id ?? 'none'}>
            <Link className="chart-row" to={categoryPath(id)}>
              <span className="name">{name}</span>{' '}
              {series(now, current, 'now')}{' '}
              {series(before, previous, 'before')}
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
