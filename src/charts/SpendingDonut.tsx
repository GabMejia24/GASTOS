import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { categoryPath } from '@/charts/categoryPath';
import { arcs, percentText, ringPath } from '@/charts/donut';
import { formatMoney } from '@/finance/money';
import type { MonthTop } from '@/finance/types';

/** How many categories have a part of their own: one for each chart colour. */
export const RING_PARTS = 5;

type Part = { key: string; name: string; spent: number; colour: string; to: string | null; note?: string };

function partsOf({ top, others, othersCount }: MonthTop): Part[] {
  const parts: Part[] = top.map(({ id, name, spent }, i) => ({
    key: id ?? 'none',
    name,
    spent,
    colour: `var(--chart-${i + 1})`,
    to: categoryPath(id),
  }));
  if (othersCount > 0) {
    const note = `${othersCount} ${othersCount === 1 ? 'categoría' : 'categorías'}`;
    parts.push({ key: 'others', name: 'Otras', spent: others, colour: 'var(--tile-strong)', to: null, note });
  }
  return parts;
}

/** The ring is only to look at and to point at: the list beside it says everything. */
export function SpendingDonut({ data }: { data: MonthTop }) {
  const navigate = useNavigate();
  /** The part pointed at, or whose row is; and the one whose row shows the focus. */
  const [pointed, setPointed] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const { totalPositive, refunds } = data;
  const parts = partsOf(data);
  // A new read may leave out the part that was highlighted: then none is.
  const active = [pointed, focused].find((key) => parts.some((part) => part.key === key)) ?? null;
  const found = arcs(parts.map((part) => part.spent));
  const total = formatMoney(totalPositive);

  return (
    <>
      {parts.length === 0 ? (
        <p>No hay gastos que dibujar en el anillo.</p>
      ) : (
        <div className="donut">
          <div className="ring">
            <svg viewBox="0 0 200 200" aria-hidden="true" focusable="false">
              {parts.map(({ key, colour, to }, i) => (
                <path
                  key={key}
                  d={ringPath(found[i]!)}
                  fillRule="evenodd"
                  style={{ fill: colour }}
                  className={[
                    parts.length > 1 && 'apart',
                    to && 'opens',
                    active !== null && active !== key && 'faded',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  data-to={to ?? undefined}
                  onPointerEnter={() => setPointed(key)}
                  onPointerLeave={() => setPointed(null)}
                  onClick={to ? () => void navigate(to) : undefined}
                />
              ))}
            </svg>
            <p className="total">
              <strong className={total.length > 15 ? 'long' : undefined}>{total}</strong> <span>Gastos</span>
            </p>
          </div>
          <ul className="parts">
            {parts.map(({ key, name, spent, colour, to, note }) => {
              const content = (
                <>
                  <span className="swatch" style={{ background: colour }} aria-hidden="true" />
                  <span className="what">
                    <span className="name">{name}</span> {note && <small>{note}</small>}
                  </span>{' '}
                  <span className="sum">
                    <span>{formatMoney(spent)}</span> <small>{percentText(spent, totalPositive)}</small>
                  </span>
                </>
              );
              return (
                <li
                  key={key}
                  className={active === key ? 'active' : undefined}
                  onMouseEnter={() => setPointed(key)}
                  onMouseLeave={() => setPointed(null)}
                  // Not after a tap, such as on coming back: nothing there would undo it.
                  onFocus={(event) => event.target.matches(':focus-visible') && setFocused(key)}
                  onBlur={() => setFocused(null)}
                >
                  {to ? (
                    <Link className="chart-row" to={to}>
                      {content}
                    </Link>
                  ) : (
                    <span className="chart-row">{content}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {refunds < 0 && parts.length > 0 && (
        <p className="note">
          En otras categorías, las devoluciones superaron los gastos por {formatMoney(-refunds)}.
        </p>
      )}
    </>
  );
}
