import { type FormEvent, useRef, useState } from 'react';
import { ErrorText, SaveButton, TextField } from '@/finance/fields';
import type { Category } from '@/finance/types';
import { useSave } from '@/finance/useSave';
import { IconPicker } from '@/ui/IconPicker';
import { iconName } from '@/ui/iconName';
import { Sheet } from '@/ui/Sheet';

type Props = { category?: Category; onClose: () => void };

export function CategorySheet({ category, onClose }: Props) {
  const [name, setName] = useState(category?.name ?? '');
  // The stored text, so an icon this version does not know is kept unless another is picked.
  const [icon, setIcon] = useState(category?.icon ?? 'estrella');
  const [problem, setProblem] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const { busy, error, setError, save } = useSave();

  function submit(event: FormEvent) {
    event.preventDefault();
    const missing = !name.trim();
    setProblem(missing ? 'Escribe un nombre.' : '');
    if (missing) {
      setError('');
      field.current!.focus();
      return;
    }
    void save((api) => api.saveCategory({ id: category?.id ?? null, name, icon }), onClose);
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
              disabled={busy}
              onClick={() => void save((api) => api.archiveCategory(category.id, !category.archived), onClose)}
            >
              {category.archived ? 'Recuperar categoría' : 'Archivar categoría'}
            </button>
            {!category.archived && <p className="muted">Al archivarla se quita su presupuesto desde este mes.</p>}
          </>
        )}
      </form>
    </Sheet>
  );
}
