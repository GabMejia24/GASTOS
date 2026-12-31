import { useId, useRef, useState } from 'react';
import { useIngestAddress } from '@/finance/ingestAddress';
import { SETTINGS_FAILED, SETTINGS_STALE, STATUS_FAILED, STATUS_STALE } from '@/finance/messages';
import { fullMoment, timeAgo } from '@/finance/months';
import { ReadNotice } from '@/finance/ReadNotice';
import { CreateKeySheet, RevokeKeySheet } from '@/finance/sheets/KeySheet';
import { MailSheet } from '@/finance/sheets/MailSheet';
import type { MailSettings, MailStatus } from '@/finance/types';
import { Updating } from '@/finance/Updating';
import { useMailStatus } from '@/finance/useMailStatus';
import { useRead } from '@/finance/useRead';

/** What each sheet was opened with. */
type Open = { sheet: 'create' } | { sheet: 'revoke' } | { sheet: 'settings'; settings: MailSettings };

export function MailSection() {
  const status = useMailStatus();
  const settings = useRead('mail-settings', (api) => api.mailSettings(), { keep: true });
  const [open, setOpen] = useState<Open | null>(null);
  const region = useRef<HTMLElement>(null);
  const heading = useId();
  const close = () => setOpen(null);
  const found = status.data;
  // What a save changed is still on its way: nothing is opened over the old answer. The buttons
  // keep the focus, so they only look disabled.
  const noKey = status.updating || status.stale;
  const oldSettings = settings.updating || settings.stale;

  return (
    <section ref={region} aria-labelledby={heading} tabIndex={-1}>
      <h2 id={heading} className="group">
        Correo
      </h2>
      <Updating on={status.updating || settings.updating} />
      <ReadNotice
        read={status}
        loading="Cargando el estado del correo"
        failed={STATUS_FAILED}
        stale={STATUS_STALE}
        what="estado del correo"
        region={region}
      />
      <ReadNotice
        read={settings}
        loading="Cargando los ajustes del correo"
        failed={SETTINGS_FAILED}
        stale={SETTINGS_STALE}
        what="ajustes del correo"
        region={region}
      />
      {found && found.unreadTotal > 0 && <Unread status={found} />}
      <div className="card stack mail">
        {found && (
          <>
            <Status status={found} />
            <button
              // Once connected, another key would stop the script: not the thing to reach for.
              className={found.connected ? 'button secondary large' : 'button large'}
              type="button"
              aria-disabled={noKey || undefined}
              onClick={() => !noKey && setOpen({ sheet: 'create' })}
            >
              Crear clave
            </button>
            {found.connected && (
              <button
                className="button secondary large"
                type="button"
                aria-disabled={status.updating || undefined}
                onClick={() => !status.updating && setOpen({ sheet: 'revoke' })}
              >
                Anular clave
              </button>
            )}
          </>
        )}
        <button
          className="button secondary large"
          type="button"
          disabled={!settings.data}
          aria-disabled={oldSettings || undefined}
          onClick={() => !oldSettings && setOpen({ sheet: 'settings', settings: settings.data! })}
        >
          Ajustes del correo
        </button>
      </div>
      {open?.sheet === 'create' && (
        <CreateKeySheet replaces={found?.connected ?? false} current={status.current} onClose={close} />
      )}
      {open?.sheet === 'revoke' && <RevokeKeySheet onClose={close} />}
      {open?.sheet === 'settings' && <MailSheet settings={open.settings} current={settings.current} onClose={close} />}
    </section>
  );
}

function Status({ status }: { status: MailStatus }) {
  const { connected, lastReadAt, lastEmailAt } = status;
  const address = useIngestAddress();
  if (!connected) return <p>Sin conectar. Los gastos de tus correos todavía no entran en la app.</p>;
  const script = (
    <div>
      <p className="muted">Dirección para el script (GASTOS_URL):</p>
      <p className="address">{address}</p>
    </div>
  );
  if (!lastReadAt) {
    return (
      <>
        <p>Conectado. Esperando la primera lectura.</p>
        {script}
      </>
    );
  }

  return (
    <>
      <Moment words="Última lectura" instant={lastReadAt} />
      {lastEmailAt ? (
        <Moment words="Último aviso de un banco" instant={lastEmailAt} />
      ) : (
        <p>Todavía no ha llegado ningún aviso de un banco.</p>
      )}
      {script}
    </>
  );
}

/** The notices the app could not read: the only trace of that money is the email itself. */
function Unread({ status }: { status: MailStatus }) {
  const { unreadTotal: total, unread } = status;
  return (
    <div className="card unread">
      <p>
        {total === 1
          ? 'La app no entendió 1 aviso de los últimos 30 días. No está en tus totales: busca ese correo y revísalo.'
          : `La app no entendió ${total} avisos de los últimos 30 días. No están en tus totales: busca esos correos y revísalos.`}
      </p>
      <ul aria-label="Avisos sin entender">
        {unread.map(({ bank, receivedAt }, i) => (
          // Two notices of one bank may have arrived at the same moment.
          <li key={i}>
            {bank && bank !== 'Desconocido' ? bank : 'Banco desconocido'} · {fullMoment(receivedAt)}
          </li>
        ))}
      </ul>
      {total > unread.length && <p className="muted">Se muestran los {unread.length} más recientes.</p>}
    </div>
  );
}

/** How long ago, with the exact date under it: a phone has no hover to show it. */
function Moment({ words, instant }: { words: string; instant: string }) {
  return (
    <div>
      <p>
        {words}: {timeAgo(instant)}
      </p>
      <time className="muted" dateTime={instant}>
        {fullMoment(instant)}
      </time>
    </div>
  );
}
