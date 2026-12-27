import { type ReactNode, useRef } from 'react';
import { useFinance } from '@/finance/FinanceProvider';
import { CHART_FAILED, CHART_STALE } from '@/finance/messages';
import type { Read } from '@/finance/useRead';

type CardProps = { title: string; children: ReactNode };

export function ChartCard({ title, children }: CardProps) {
  return (
    <section className="card chart" aria-label={title} tabIndex={-1}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** A card with a read of its own: what happens to it stays inside. */
export function ReadCard<T>({ title, read, children }: { title: string; read: Read<T>; children: (data: T) => ReactNode }) {
  // While everything is old the app already says so, with its own way to try again.
  const { stale: allStale } = useFinance();
  const { status, data, stale, retry } = read;
  const body = useRef<HTMLDivElement>(null);

  // The button goes away with the answer, so the focus moves to the card first.
  function again() {
    body.current!.closest('section')!.focus({ preventScroll: true });
    retry();
  }
  const notice = status === 'failed' ? CHART_FAILED : stale && !allStale ? CHART_STALE : '';

  return (
    <ChartCard title={title}>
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
