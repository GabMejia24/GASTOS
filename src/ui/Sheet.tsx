import { type ReactNode, useEffect, useId, useLayoutEffect, useRef } from 'react';
import { leaveSheet } from '@/ui/motion';

type Props = {
  title: string;
  onClose: () => void;
  /** While true nothing closes the sheet, such as while it saves. */
  busy?: boolean;
  children: ReactNode;
};

/** A modal dialog: from the bottom on phones, centred on wide screens. */
export function Sheet({ title, onClose, busy = false, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const close = () => {
    if (!busy) onClose();
  };

  useLayoutEffect(() => leaveSheet(ref.current!), []);

  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }, []);

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      // Refusing the key stops the browser before it asks to cancel.
      onKeyDown={(event) => {
        if (busy && event.key === 'Escape') event.preventDefault();
      }}
      // A browser may close it all the same, such as on a second Back.
      onClose={() => {
        if (busy) ref.current!.showModal();
        else onClose();
      }}
      onClick={(event) => {
        // Only the backdrop reports the dialog itself as the target.
        if (event.target === ref.current) close();
      }}
    >
      <div className="sheet-body">
        <header className="sheet-head">
          <h2 id={heading} tabIndex={-1}>
            {title}
          </h2>
          <button className="link" type="button" disabled={busy} onClick={close}>
            Cerrar
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
