import { useEffect, useRef, useState } from 'react';
import { ErrorText } from '@/finance/fields';
import { useSave } from '@/finance/useSave';
import { Sheet } from '@/ui/Sheet';

const NOT_COPIED = 'No se pudo copiar. Selecciona la clave y cópiala a mano.';

/**
 * The key lives only here, in the state of this sheet, and goes when it closes. It must not
 * reach storage, the address, a log or a message.
 */
export function CreateKeySheet({ replaces, onClose }: { replaces: boolean; onClose: () => void }) {
  const [key, setKey] = useState('');
  /** Null until copying was tried. */
  const [copied, setCopied] = useState<boolean | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const { busy, error, save } = useSave();

  // The button that had the focus is gone with the key on screen.
  useEffect(() => {
    if (key) box.current!.focus();
  }, [key]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(key);
      setCopied(true);
    } catch {
      setCopied(false);
      box.current?.focus();
      box.current?.select();
    }
  }

  return (
    <Sheet title="Clave del correo" busy={busy} onClose={onClose}>
      <div className="stack">
        {key ? (
          <>
            <p>
              Pégala solo en el script. Nunca la escribas en un chat ni se la mandes a nadie. Al cerrar, no se puede
              volver a ver.
            </p>
            <textarea
              ref={box}
              className="field secret"
              aria-label="Clave"
              value={key}
              readOnly
              rows={3}
              spellCheck={false}
              autoComplete="off"
              // Left out of the copy that animates out when the sheet closes.
              data-secret
              onFocus={(event) => event.currentTarget.select()}
            />
            <button className="button large" type="button" onClick={() => void copy()}>
              Copiar clave
            </button>
            <p role="status">{copied ? 'Clave copiada.' : ''}</p>
            <ErrorText>{copied === false ? NOT_COPIED : ''}</ErrorText>
          </>
        ) : (
          <>
            <p>
              {replaces
                ? 'Ya hay una clave. Si creas otra, el script que tienes ahora deja de funcionar hasta que pegues la nueva.'
                : 'Con esta clave tu script de correo envía los gastos a la app. Se muestra una sola vez: ten el script a mano.'}
            </p>
            <ErrorText>{error}</ErrorText>
            <button
              className="button large"
              type="button"
              disabled={busy}
              onClick={() => void save(async (api) => setKey(await api.createIngestKey()))}
            >
              {busy ? 'Creando' : replaces ? 'Crear otra clave' : 'Crear la clave'}
            </button>
          </>
        )}
      </div>
    </Sheet>
  );
}

export function RevokeKeySheet({ onClose }: { onClose: () => void }) {
  const { busy, error, save } = useSave();

  return (
    <Sheet title="Anular la clave" busy={busy} onClose={onClose}>
      <div className="stack">
        <p>
          La app dejará de recibir los gastos del correo hasta que crees otra clave y la pegues en el script. Lo que ya
          entró se queda.
        </p>
        <ErrorText>{error}</ErrorText>
        <button
          className="button large"
          type="button"
          disabled={busy}
          onClick={() => void save((api) => api.revokeIngestKey(), onClose)}
        >
          {busy ? 'Anulando' : 'Anular clave'}
        </button>
      </div>
    </Sheet>
  );
}
