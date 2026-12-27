import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ICON_NAMES, Icon } from './icons';

// Los 37 iconos para elegir y los 5 de navegación (secciones y meses).
const ICON_COUNT = 42;

describe('Icon', () => {
  it('lista todos los iconos', () => {
    expect(ICON_NAMES).toHaveLength(ICON_COUNT);
  });

  it.each(ICON_NAMES)('renderiza %s con al menos una forma', (name) => {
    const { container } = render(<Icon name={name} />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.querySelector('path, circle, rect')).not.toBeNull();
  });

  it('se oculta a lectores de pantalla sin título', () => {
    const { container } = render(<Icon name="navInicio" />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).not.toHaveAttribute('role');
    expect(svg).not.toHaveAttribute('aria-label');
  });

  it('expone un nombre accesible con título', () => {
    const { getByRole } = render(<Icon name="cafe" title="Café" />);
    const svg = getByRole('img', { name: 'Café' });
    expect(svg.tagName.toLowerCase()).toBe('svg');
    expect(svg).not.toHaveAttribute('aria-hidden');
  });
});
