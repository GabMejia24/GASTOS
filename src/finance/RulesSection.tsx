import { useId, useRef, useState } from 'react';
import { useFinance } from '@/finance/FinanceProvider';
import { TextField } from '@/finance/fields';
import { RULES_FAILED, RULES_STALE } from '@/finance/messages';
import { ReadNotice } from '@/finance/ReadNotice';
import { RuleSheet } from '@/finance/sheets/RuleSheet';
import { plainText } from '@/finance/text';
import type { Rule } from '@/finance/types';
import { Updating } from '@/finance/Updating';
import { useRead } from '@/finance/useRead';
import { Icon } from '@/ui/icons';

const matches = (count: number) =>
  count === 0 ? 'Ninguna regla coincide.' : count === 1 ? '1 regla' : `${count} reglas`;

export function RulesSection() {
  const { categories } = useFinance();
  const read = useRead('rules', (api) => api.rules(), { keep: true });
  /** With many rules the list stays closed until asked for. */
  const [shown, setShown] = useState(false);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<{ rule?: Rule } | null>(null);
  const region = useRef<HTMLElement>(null);
  const heading = useId();
  const list = useId();
  const rules = read.data;

  const sought = plainText(search);
  const found = (rules ?? [])
    .map((rule) => ({ rule, category: categories.find((c) => c.id === rule.categoryId) }))
    .filter(({ rule, category }) => [rule.contains, category?.name ?? ''].some((t) => plainText(t).includes(sought)))
    .sort((a, b) => plainText(a.rule.contains).localeCompare(plainText(b.rule.contains), 'es'));

  /** What a save changed is still on its way, or could not be read: the list is the old one. */
  const old = read.updating || read.stale;
  const edit = (next: { rule?: Rule }) => {
    if (!old) setOpen(next);
  };

  return (
    <section ref={region} aria-labelledby={heading} tabIndex={-1}>
      <h2 id={heading} className="group">
        Reglas
      </h2>
      <Updating on={read.updating} />
      <ReadNotice
        read={read}
        loading="Cargando las reglas"
        failed={RULES_FAILED}
        stale={RULES_STALE}
        what="reglas"
        region={region}
      />
      {rules && (
        <>
          <div className="card stack">
            <p>
              Si el nombre del comercio contiene el texto de una regla, el gasto va a su categoría. Si varias coinciden,
              gana la del texto más largo.
            </p>
            <p className="muted">Los cambios solo afectan a los gastos nuevos.</p>
            {rules.length === 0 ? (
              <p>Todavía no tienes reglas.</p>
            ) : (
              <button
                className="button secondary large"
                type="button"
                aria-expanded={shown}
                aria-controls={list}
                onClick={() => setShown(!shown)}
              >
                {shown ? 'Ocultar reglas' : rules.length === 1 ? 'Ver la regla' : `Ver las ${rules.length} reglas`}
              </button>
            )}
            <button
              className="button large"
              type="button"
              aria-disabled={old || undefined}
              onClick={() => edit({})}
            >
              Añadir regla
            </button>
          </div>
          <div id={list}>
            {shown && rules.length > 0 && (
              <div className="stack">
                <TextField label="Buscar regla" value={search} onChange={setSearch} />
                {/* Always in the page, so that what it comes to say is announced. */}
                <p className="muted found" role="status" aria-label="Resultado de la búsqueda">
                  {sought && matches(found.length)}
                </p>
                {found.length > 0 && (
                  <ul className="categories rules" aria-label="Reglas">
                    {found.map(({ rule, category }) => (
                      <li key={rule.id}>
                        <button type="button" aria-disabled={old || undefined} onClick={() => edit({ rule })}>
                          <span className="what">
                            <span className="name">{rule.contains}</span>
                            <small>
                              {category?.name}
                              {category?.archived && ' · archivada: no se aplica'}
                            </small>
                          </span>
                          <Icon name="navSiguiente" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </>
      )}
      {open && (
        <RuleSheet rule={open.rule} rules={rules!} current={read.current} onClose={() => setOpen(null)} />
      )}
    </section>
  );
}
