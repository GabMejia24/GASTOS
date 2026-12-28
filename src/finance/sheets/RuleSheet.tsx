import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useFinance } from '@/finance/FinanceProvider';
import { ErrorText, SaveButton, TextField } from '@/finance/fields';
import { plainText } from '@/finance/text';
import type { Rule } from '@/finance/types';
import { useChanged } from '@/finance/useChanged';
import { useSave } from '@/finance/useSave';
import { Sheet } from '@/ui/Sheet';

type Props = {
  rule?: Rule;
  /** The same rule as last read; null for a new one, or once it is gone. */
  live: Rule | null;
  onClose: () => void;
};

export function RuleSheet({ rule, live, onClose }: Props) {
  const { categories } = useFinance();
  const [contains, setContains] = useState(rule?.contains ?? '');
  const [categoryId, setCategoryId] = useState(rule?.categoryId ?? '');
  const [problem, setProblem] = useState('');
  const [deleting, setDeleting] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const choice = useRef<HTMLSelectElement>(null);
  const warning = useRef<HTMLDivElement>(null);
  const changed = useChanged(live);
  const { busy, error, setError, save } = useSave();
  // An archived category is offered only to the rule that already has it.
  const offered = categories.filter((c) => !c.archived || c.id === rule?.categoryId);

  useEffect(() => {
    if (deleting) warning.current!.focus();
  }, [deleting]);

  function submit(event: FormEvent) {
    event.preventDefault();
    // Enter must not save while the deletion waits to be confirmed.
    if (deleting) return;
    setProblem('');
    setError('');
    if (plainText(contains).length < 2) {
      setProblem('Escribe al menos 2 letras o números.');
      field.current!.focus();
      return;
    }
    const category = categories.find((c) => c.id === categoryId);
    if (!category || category.archived) {
      setError(category ? 'Esta categoría está archivada. Elige otra.' : 'Elige una categoría.');
      choice.current!.focus();
      return;
    }
    if (changed) {
      setError('Esta regla cambió mientras la editabas. Ciérrala y ábrela de nuevo.');
      return;
    }
    void save((api) => api.saveRule({ id: rule?.id ?? null, contains, categoryId }), onClose);
  }

  return (
    <Sheet title={rule ? 'Regla' : 'Nueva regla'} busy={busy} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <TextField
          label="El comercio contiene"
          value={contains}
          onChange={setContains}
          maxLength={60}
          problem={problem}
          ref={field}
        />
        <label className="field">
          <span>Categoría</span>
          <select ref={choice} value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
            <option value="">Elige una</option>
            {offered.map((c) => (
              <option key={c.id} value={c.id}>
                {c.archived ? `${c.name} (archivada)` : c.name}
              </option>
            ))}
          </select>
        </label>
        <ErrorText>{error}</ErrorText>
        {deleting ? (
          <>
            <div className="callout" role="alert" tabIndex={-1} ref={warning}>
              ¿Borrar la regla «{rule!.contains}»? Los gastos que ya clasificó conservan su categoría.
            </div>
            <button
              className="button large"
              type="button"
              disabled={busy}
              onClick={() => void save((api) => api.deleteRule(rule!.id), onClose)}
            >
              {busy ? 'Borrando' : 'Sí, borrar'}
            </button>
            <button className="button secondary large" type="button" disabled={busy} onClick={() => setDeleting(false)}>
              No, conservar
            </button>
          </>
        ) : (
          <>
            <SaveButton busy={busy}>Guardar</SaveButton>
            {rule && (
              <button
                className="button secondary large"
                type="button"
                disabled={busy}
                onClick={() => {
                  setError('');
                  setDeleting(true);
                }}
              >
                Borrar regla
              </button>
            )}
          </>
        )}
      </form>
    </Sheet>
  );
}
