import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdatePrompt } from '@/shell/UpdatePrompt';

const update = vi.fn(async () => {});
let needRefresh = false;

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({ needRefresh: [needRefresh, () => {}], updateServiceWorker: update }),
}));

beforeEach(() => update.mockClear());

describe('UpdatePrompt', () => {
  it('stays hidden while there is nothing new', () => {
    needRefresh = false;
    const { container } = render(<UpdatePrompt />);
    expect(container).toBeEmptyDOMElement();
  });

  it('offers the new version', async () => {
    needRefresh = true;
    render(<UpdatePrompt />);
    expect(screen.getByRole('status')).toHaveTextContent('Hay una versión nueva');
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(update).toHaveBeenCalledWith(true);
  });

  it('can be put off until the next load', async () => {
    needRefresh = true;
    const { container } = render(<UpdatePrompt />);
    await userEvent.click(screen.getByRole('button', { name: 'Ahora no' }));
    expect(container).toBeEmptyDOMElement();
    expect(update).not.toHaveBeenCalled();
  });
});
