import type { RefObject } from 'react';
import { useFinance } from '@/finance/FinanceProvider';
import type { Read } from '@/finance/useRead';

type Props = {
  read: Read<unknown>;
  /** Said when there is nothing to show, and when what is shown may be old. */
  failed: string;
  stale: string;
  loading: string;
  /** Names the retry button apart from others on the same screen. */
  what?: string;
  /** Takes the focus, because the button goes away with the answer. */
  region: RefObject<HTMLElement | null>;
};

/** What a part with a read of its own says while it loads or when it cannot be read. */
export function ReadNotice({ read, failed, stale, loading, what, region }: Props) {
  // While everything is old the app already says so, with its own way to try again.
  const { stale: allStale } = useFinance();

  if (read.status === 'loading') {
    return (
      <p className="card muted" role="status">
        {loading}
      </p>
    );
  }
  if (read.status === 'ready' && (!read.stale || allStale)) return null;

  return (
    <div className="card list-notice">
      <p role="alert">{read.status === 'failed' ? failed : stale}</p>
      <button
        className="link"
        type="button"
        aria-label={what && `Volver a intentar: ${what}`}
        onClick={() => {
          region.current!.focus({ preventScroll: true });
          read.retry();
        }}
      >
        Volver a intentar
      </button>
    </div>
  );
}
