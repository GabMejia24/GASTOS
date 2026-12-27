import type { CSSProperties } from 'react';
import { Link } from 'react-router';
import { categoryPath } from '@/charts/categoryPath';
import { formatMoney } from '@/finance/money';
import type { CategoryMonth } from '@/finance/types';

/** What the summary says of each category, longest bar first. */
export function CategoryBars({ categories }: { categories: CategoryMonth[] }) {
  const shown = categories.filter((c) => c.spent !== 0 || c.budget > 0).sort((a, b) => b.spent - a.spent);
  // One scale for every bar and every budget mark.
  const most = Math.max(...shown.map((c) => Math.max(c.spent, c.budget)));
  const at = (value: number) => `${(value / most) * 100}%`;

  if (shown.length === 0) return <p>Ninguna categoría tiene gasto contado ni presupuesto.</p>;

  return (
    <>
      {shown.some((c) => c.budget > 0) && <p className="muted">La raya marca el presupuesto.</p>}
      <ul className="bars">
        {shown.map(({ id, name, budget, spent }) => (
          <li key={id ?? 'none'}>
            <Link className="chart-row" to={categoryPath(id)}>
              <span className="name">{name}</span>{' '}
              <span className="track" aria-hidden="true">
                {spent > 0 && <span className="fill" style={{ width: at(spent) }} />}
                {budget > 0 && <span className="mark" style={{ '--at': at(budget) } as CSSProperties} />}
              </span>
              <span className="amounts">
                <span>{formatMoney(spent)}</span>
                {budget > 0 && (
                  <>
                    {' '}
                    <span>de {formatMoney(budget)}</span>
                  </>
                )}
              </span>{' '}
              {budget > 0 && spent > budget && <span className="excess">Te pasaste del presupuesto</span>}
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
