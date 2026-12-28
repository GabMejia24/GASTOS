import { useId, useRef, useState } from 'react';
import { SETTINGS_FAILED, SETTINGS_STALE, STATUS_FAILED, STATUS_STALE } from '@/finance/messages';
import { fullMoment, timeAgo } from '@/finance/months';
import { ReadNotice } from '@/finance/ReadNotice';
import { CreateKeySheet, RevokeKeySheet } from '@/finance/sheets/KeySheet';
import { MailSheet } from '@/finance/sheets/MailSheet';
import type { MailSettings, MailStatus } from '@/finance/types';
import { useMailStatus } from '@/finance/useMailStatus';
import { useRead } from '@/finance/useRead';

/** What each sheet was opened with. */
type Open = { sheet: 'create'; replaces: boolean } | { sheet: 'revoke' } | { sheet: 'settings'; settings: MailSettings };

export function MailSection() {
  const status = useMailStatus();
  const settings = useRead('mail-settings', (api) => api.mailSettings(), { keep: true });
  const [open, setOpen] = useState<Open | null>(null);
  const region = useRef<HTMLElement>(null);
  const heading = useId();
  const close = () => setOpen(null);
  const found = status.data;

  return (
    <section ref={region} aria-labelledby={heading} tabIndex={-1}>
      <h2 id={heading} className="group">
        Correo
      </h2>
      <ReadNotice read={status} failed={STATUS_FAILED} stale={STATUS_STALE} region={region} />
      <ReadNotice read={settings} failed={SETTINGS_FAILED} stale={SETTINGS_STALE} region={region} />
      <div className="card stack mail">
        {found && (
          <>
            <Status status={found} />
            <button
              // Once connected, another key would stop the script: not the thing to reach for.
              className={found.connected ? 'button secondary large' : 'button large'}
              type="button"
              onClick={() => setOpen({ sheet: 'create', replaces: found.connected })}
            >
              Crear clave
            </button>
            {found.connected && (
              <button className="button secondary large" type="button" onClick={() => setOpen({ sheet: 'revoke' })}>
                Anular clave
              </button>
            )}
          </>
        )}
        <button
          className="button secondary large"
          type="button"
          disabled={!settings.data}
          onClick={() => setOpen({ sheet: 'settings', settings: settings.data! })}
        >
          Ajustes del correo
        </button>
      </div>
      {open?.sheet === 'create' && <CreateKeySheet replaces={open.replaces} onClose={close} />}
      {open?.sheet === 'revoke' && <RevokeKeySheet onClose={close} />}
      {open?.sheet === 'settings' && <MailSheet settings={open.settings} live={settings.data!} onClose={close} />}
    </section>
  );
}

function Status({ status }: { status: MailStatus }) {
  const { connected, lastReadAt, lastEmailAt } = status;
  if (!connected) return <p>Sin conectar. Los gastos de tus correos todavía no entran en la app.</p>;
  if (!lastReadAt) return <p>Conectado. Esperando la primera lectura.</p>;

  return (
    <>
      <Moment words="Última lectura" instant={lastReadAt} />
      {lastEmailAt ? (
        <Moment words="Último aviso de un banco" instant={lastEmailAt} />
      ) : (
        <p>Todavía no ha llegado ningún aviso de un banco.</p>
      )}
    </>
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
