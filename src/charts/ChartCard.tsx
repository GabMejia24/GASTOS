import { type ReactNode, useRef } from 'react';
import { useFinance } from '@/finance/FinanceProvider';
import { CHART_FAILED, CHART_STALE } from '@/finance/messages';
import { Updating } from '@/finance/Updating';
import type { Read } from '@/finance/useRead';

/** `returns` marks the heading that takes the focus on coming back after using the chart itself. */
type CardProps = { title: string; returns?: boolean; children: ReactNode };

export function ChartCard({ title, returns, children }: CardProps) {
  return (
    <section className="card chart" aria-label={title} tabIndex={-1}>
      <h3 tabIndex={-1} data-return={returns || undefined}>
        {title}
      </h3>
      {children}
    </section>
  );
}

/** A card with a read of its own: what happens to it stays inside. */
type ReadCardProps<T> = Omit<CardProps, 'children'> & {
  read: Read<T>;
  /** One card of those updating together announces it. */
  announce?: boolean;
  children: (data: T) => ReactNode;
};

export function ReadCard<T>({ read, announce, children, ...card }: ReadCardProps<T>) {
  // While everything is old the app already says so, with its own way to try again.
  const { stale: allStale } = useFinance();
  const { status, data, stale, updating, retry } = read;
  const body = useRef<HTMLDivElement>(null);

  // The button goes away with the answer, so the focus moves to the card first.
  function again() {
    body.current!.closest('section')!.focus({ preventScroll: true });
    retry();
  }
  const notice = status === 'failed' ? CHART_FAILED : stale && !allStale ? CHART_STALE : '';

  return (
    <ChartCard {...card}>
      <Updating on={updating} announce={announce} />
      <div ref={body}>
        {status === 'loading' && (
          <p className="muted" role="status">
            Cargando gráfica
          </p>
        )}
        {notice && (
          <div className="chart-notice">
            <p role="alert">{notice}</p>
            <button className="link" type="button" onClick={again}>
              Volver a intentar
            </button>
          </div>
        )}
        {data !== null && children(data)}
      </div>
    </ChartCard>
  );
}
