import { type FormEvent, useId, useRef, useState } from 'react';
import { useFinance } from '@/finance/FinanceProvider';
import { ErrorText, SaveButton, TextField } from '@/finance/fields';
import { currentMonth, monthName } from '@/finance/months';
import type { Category } from '@/finance/types';
import { useUnchanged } from '@/finance/useUnchanged';
import { useSave } from '@/finance/useSave';
import { IconPicker } from '@/ui/IconPicker';
import { iconName } from '@/ui/iconName';
import { Sheet } from '@/ui/Sheet';

type Props = { category?: Category; onClose: () => void };

export function CategorySheet({ category, onClose }: Props) {
  const finance = useFinance();
  const [name, setName] = useState(category?.name ?? '');
  // The stored text, so an icon this version does not know is kept unless another is picked.
  const [icon, setIcon] = useState(category?.icon ?? 'estrella');
  const [problem, setProblem] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const { busy, error, setError, save } = useSave();
  const unsaved = useId();
  const unchanged = useUnchanged(
    finance,
    finance.current,
    (data) => data.categories.find((c) => c.id === category?.id) ?? null,
    'Esta categoría cambió mientras la editabas. Ciérrala y ábrela de nuevo.',
  );
  // Archiving closes the sheet, so it waits until nothing typed would be lost.
  const edited = category !== undefined && (name !== category.name || icon !== category.icon);

  function submit(event: FormEvent) {
    event.preventDefault();
    const missing = !name.trim();
    setProblem(missing ? 'Escribe un nombre.' : '');
    if (missing) {
      setError('');
      field.current!.focus();
      return;
    }
    // A new one has nothing to write over.
    void save((api) => api.saveCategory({ id: category?.id ?? null, name, icon }), onClose, category && unchanged);
  }

  return (
    <Sheet title={category?.name ?? 'Nueva categoría'} busy={busy} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <TextField label="Nombre" value={name} onChange={setName} maxLength={40} problem={problem} ref={field} />
        <IconPicker value={iconName(icon)} onChange={setIcon} />
        <ErrorText>{error}</ErrorText>
        <SaveButton busy={busy}>Guardar</SaveButton>
        {category?.role === 'debts' && <p className="muted">No se puede archivar: aquí van los préstamos.</p>}
        {category && category.role !== 'debts' && (
          <>
            <button
              className="button secondary large"
              type="button"
              disabled={busy || edited}
              aria-describedby={edited ? unsaved : undefined}
              onClick={() => void save((api) => api.archiveCategory(category.id, !category.archived), onClose)}
            >
              {category.archived ? 'Recuperar categoría' : 'Archivar categoría'}
            </button>
            {edited && (
              <p id={unsaved} className="muted hint">
                Guarda o descarta los cambios antes de {category.archived ? 'recuperar' : 'archivar'}.
              </p>
            )}
            <p className="muted hint">
              {category.archived
                ? 'Al recuperarla tendrás que ponerle presupuesto otra vez.'
                : `Al archivarla se quita su presupuesto desde ${monthName(currentMonth()).toLowerCase()}.`}
            </p>
          </>
        )}
      </form>
    </Sheet>
  );
}
