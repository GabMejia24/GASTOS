import { type ReactNode, useEffect, useId, useLayoutEffect, useRef } from 'react';
import { leaveSheet } from '@/ui/motion';

type Props = { title: string; onClose: () => void; children: ReactNode };

/** A modal dialog: from the bottom on phones, centred on wide screens. */
export function Sheet({ title, onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();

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
        onClose();
      }}
      onClick={(event) => {
        // Only the backdrop reports the dialog itself as the target.
        if (event.target === ref.current) onClose();
      }}
    >
      <div className="sheet-body">
        <header className="sheet-head">
          <h2 id={heading} tabIndex={-1}>
            {title}
          </h2>
          <button className="link" type="button" onClick={onClose}>
            Cerrar
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
