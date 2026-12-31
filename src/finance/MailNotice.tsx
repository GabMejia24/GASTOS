import { Link } from 'react-router';
import { momentOf } from '@/finance/months';
import type { MailStatus } from '@/finance/types';
import { useMailStatus } from '@/finance/useMailStatus';

/** Warns when expenses may be missing: the mail is not coming in, or a notice was not understood. */
export function MailNotice() {
  const { data, stale } = useMailStatus();
  // An old warning may no longer be true: without a current answer, nothing is said.
  if (!data || stale) return null;
  const words = data.connected ? warning(data) : '';

  return (
    <>
      {words && (
        <p className="card home-notice">
          {words}{' '}
          <Link className="link" to="/ajustes">
            Revisar en Ajustes
          </Link>
        </p>
      )}
      {data.unreadRecent && (
        <p className="card home-notice">
          Llegaron avisos de tus bancos que la app no entendió.{' '}
          <Link className="link" to="/ajustes">
            Ver cuáles en Ajustes
          </Link>
        </p>
      )}
    </>
  );
}

/** Without readings no notice can arrive, so being late says it all. */
function warning({ late, silent, lastReadAt, lastEmailAt }: MailStatus): string {
  if (late) {
    return lastReadAt
      ? `La app no ha leído tu correo desde el ${momentOf(lastReadAt)}`
      : 'La app todavía no ha leído tu correo.';
  }
  if (!silent) return '';
  return lastEmailAt
    ? `No llegan avisos de ningún banco desde el ${momentOf(lastEmailAt)}`
    : 'Todavía no ha llegado ningún aviso de un banco.';
}
