import { useState } from 'react';
import { useLeave } from '@/auth/useLeave';
import { useFinance } from '@/finance/FinanceProvider';
import { MailSection } from '@/finance/MailSection';
import { MonthNav } from '@/finance/MonthNav';
import { formatRate } from '@/finance/money';
import { monthName } from '@/finance/months';
import { RulesSection } from '@/finance/RulesSection';
import { CategorySheet } from '@/finance/sheets/CategorySheet';
import { RateSheet } from '@/finance/sheets/RateSheet';
import { Start } from '@/finance/Start';
import type { Category } from '@/finance/types';
import { Screen } from '@/screens/Screen';
import { iconName } from '@/ui/iconName';
import { Icon } from '@/ui/icons';

export function SettingsScreen() {
  const leave = useLeave();

  return (
    <Screen title="Ajustes">
      <Categories />
      <DollarRate />
      <MailSection />
      <RulesSection />
      <div className="card">
        <button className="button secondary large" type="button" onClick={() => void leave()}>
          Salir de la sesión
        </button>
      </div>
    </Screen>
  );
}

function Categories() {
  const { categories } = useFinance();
  const [open, setOpen] = useState<{ category?: Category } | null>(null);
  const active = categories.filter((c) => !c.archived);
  const archived = categories.filter((c) => c.archived);

  return (
    <section>
      <h2 className="group">Categorías</h2>
      {categories.length === 0 ? (
        // Adding one first would leave "Deudas" without being created.
        <Start />
      ) : (
        <>
          <CategoryList label="Categorías" categories={active} onOpen={(category) => setOpen({ category })} />
          <div className="add">
            <button className="button large" type="button" onClick={() => setOpen({})}>
              Añadir categoría
            </button>
          </div>
          {archived.length > 0 && (
            <>
              <h3 className="subgroup">Archivadas</h3>
              <CategoryList label="Archivadas" categories={archived} onOpen={(category) => setOpen({ category })} />
            </>
          )}
        </>
      )}
      {open && <CategorySheet category={open.category} onClose={() => setOpen(null)} />}
    </section>
  );
}

type ListProps = { label: string; categories: Category[]; onOpen: (category: Category) => void };

function CategoryList({ label, categories, onOpen }: ListProps) {
  return (
    <ul className="categories" aria-label={label}>
      {categories.map((category) => (
        <li key={category.id}>
          <button type="button" onClick={() => onOpen(category)}>
            <span className="badge" aria-hidden="true">
              <Icon name={iconName(category.icon)} />
            </span>
            <span className="name">{category.name}</span>
            <Icon name="navSiguiente" />
          </button>
        </li>
      ))}
    </ul>
  );
}

function DollarRate() {
  const { month, summary } = useFinance();
  /** The month on screen when the sheet was opened. */
  const [editing, setEditing] = useState<string | null>(null);
  const { usdRate } = summary;

  return (
    <section>
      <h2 className="group">Tasa del dólar</h2>
      <MonthNav />
      <div className="card rate">
        <p>
          <span className="muted">Tasa de {monthName(month).toLowerCase()}</span>
          {usdRate === null ? <strong>Sin tasa</strong> : <strong>{formatRate(usdRate)}</strong>}
        </p>
        <button className="button secondary" type="button" onClick={() => setEditing(month)}>
          {usdRate === null ? 'Escribir la tasa' : 'Cambiar la tasa'}
        </button>
      </div>
      {editing && <RateSheet month={editing} onClose={() => setEditing(null)} />}
    </section>
  );
}
