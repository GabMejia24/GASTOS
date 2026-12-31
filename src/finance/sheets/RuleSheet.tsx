import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useFinance } from '@/finance/FinanceProvider';
import { ErrorText, SaveButton, TextField } from '@/finance/fields';
import { plainText } from '@/finance/text';
import type { Rule } from '@/finance/types';
import type { Answer } from '@/finance/useRead';
import { useUnchanged } from '@/finance/useUnchanged';
import { useSave } from '@/finance/useSave';
import { Sheet } from '@/ui/Sheet';

type Props = {
  rule?: Rule;
  /** The rules on screen, and as they are now. */
  rules: Rule[];
  current: () => Promise<Answer<Rule[]> | null>;
  onClose: () => void;
};

export function RuleSheet({ rule, rules, current, onClose }: Props) {
  const { categories } = useFinance();
  const [contains, setContains] = useState(rule?.contains ?? '');
  const [categoryId, setCategoryId] = useState(rule?.categoryId ?? '');
  const [problem, setProblem] = useState('');
  const [deleting, setDeleting] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const choice = useRef<HTMLSelectElement>(null);
  const warning = useRef<HTMLDivElement>(null);
  const unchanged = useUnchanged(
    rules,
    current,
    (found) => found.find((r) => r.id === rule?.id) ?? null,
    'Esta regla cambió mientras la editabas. Ciérrala y ábrela de nuevo.',
  );
  const deleteButton = useRef<HTMLButtonElement>(null);
  /** The deletion was asked about and given up: the focus goes back to where it was asked. */
  const givenUp = useRef(false);
  const { busy, error, setError, save } = useSave();
  // An archived category is shown, not to be chosen, when the rule has it or it was chosen before
  // it was archived elsewhere: without it the list would show another one than the one held.
  const offered = categories.filter((c) => !c.archived || c.id === rule?.categoryId || c.id === categoryId);

  useEffect(() => {
    if (deleting) warning.current!.focus();
    else if (givenUp.current) deleteButton.current!.focus();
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
    void save((api) => api.saveRule({ id: rule?.id ?? null, contains, categoryId }), onClose, rule && unchanged);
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
              <option key={c.id} value={c.id} disabled={c.archived}>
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
              onClick={() => void save((api) => api.deleteRule(rule!.id), onClose, unchanged)}
            >
              {busy ? 'Borrando' : 'Sí, borrar'}
            </button>
            <button
              className="button secondary large"
              type="button"
              disabled={busy}
              onClick={() => {
                givenUp.current = true;
                setError('');
                setDeleting(false);
              }}
            >
              No, conservar
            </button>
          </>
        ) : (
          <>
            <SaveButton busy={busy}>Guardar</SaveButton>
            {rule && (
              <button
                ref={deleteButton}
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
