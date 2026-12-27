import { useState } from 'react';
import { Icon, type IconName } from '@/ui/icons';
import { ICON_LABELS, PICKABLE_ICONS } from '@/ui/iconName';

type Props = { value: IconName; onChange: (icon: IconName) => void };

export function IconPicker({ value, onChange }: Props) {
  const [open, setOpen] = useState(false);

  return (
    <div className="icon-picker">
      <button className="row-button" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="icon-chosen">
          <Icon name={value} />
        </span>
        <span>Icono: {ICON_LABELS[value] ?? value}</span>
        <span className="row-action">{open ? 'Cerrar' : 'Cambiar'}</span>
      </button>
      {open && (
        <div className="icon-grid" role="group" aria-label="Elige un icono">
          {PICKABLE_ICONS.map((name) => (
            <button
              key={name}
              type="button"
              aria-label={ICON_LABELS[name] ?? name}
              aria-pressed={name === value}
              onClick={() => {
                onChange(name);
                setOpen(false);
              }}
            >
              <Icon name={name} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
