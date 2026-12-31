import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { createFakeAuth, session } from '@/test/fakeAuth';
import { createFakeDb, type Row, type Seed } from '@/test/fakeDb';

const config = { ok: true, url: 'https://example.supabase.co', key: 'test-key' } as const;
const JANUARY = '2027-01-01';
const DECEMBER = '2026-12-01';

const NAMES = ['Comida', 'Transporte', 'Casa', 'Salud', 'Ocio', 'Ropa', 'Regalos', 'Viajes'];
const CATEGORIES = NAMES.map((name) => ({ id: name.toLowerCase(), name, icon: 'caja' }));

let ids = 0;
const row = (category: string | null, amount: number, extra: Row = {}): Row => ({
  id: `m${++ids}`,
  type: 'expense',
  amount,
  occurred_on: '2027-01-10',
  category_id: category,
  ...extra,
});

/** The summary and the detail reads of the fake are apart: here both say the same. */
const seed = (more: Seed = {}): Seed => ({
  categories: CATEGORIES,
  rates: { [JANUARY]: 60 },
  budgets: { [`${JANUARY}|comida`]: 400, [`${JANUARY}|casa`]: 1000, [`${JANUARY}|viajes`]: 200 },
  spent: {
    [`${JANUARY}|comida`]: 500,
    [`${JANUARY}|transporte`]: 250,
    [`${JANUARY}|salud`]: -40,
    [`${DECEMBER}|comida`]: 300,
  },
  movements: [
    row('comida', 500),
    row('transporte', 250),
    row('salud', 40, { type: 'refund' }),
    row('comida', 300, { occurred_on: '2026-12-10' }),
    row('casa', 900, { occurred_on: '2026-12-28' }),
  ],
  ...more,
});

type Db = ReturnType<typeof createFakeDb>;

async function setup(more?: Seed, { path = '/graficas', prepare = (_: Db) => {} } = {}) {
  window.history.replaceState(null, '', path);
  const db = createFakeDb(seed(more));
  prepare(db);
  const auth = createFakeAuth(session, db);
  render(<App config={config} client={auth.client} />);
  await screen.findByRole('navigation');
  return { db, user: userEvent.setup() };
}

const main = () => within(screen.getByRole('main'));
const heading = () => screen.getByRole('heading', { level: 1 });
const card = (name: string) => screen.getByRole('region', { name });
const RING = 'En qué se fue más';
const BARS = 'Gasto por categoría';
const BOTH = 'Este mes y el anterior';
const ringCard = () => within(card(RING));
const rows = (name: string) => within(card(name)).getAllByRole('link');
const parts = () => [...card(RING).querySelectorAll<SVGPathElement>('svg path')];
const drawn = (name: string) => ringCard().findByRole('link', { name: new RegExp(name) });
/** jsdom does not say whether the focus came from the keyboard: the test does. */
function focusVisible(visible: boolean) {
  const real = Element.prototype.matches;
  vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
    return selector === ':focus-visible' ? visible : real.call(this, selector);
  });
}
const navLink = (name: string) => within(screen.getByRole('navigation')).getByRole('link', { name });
const bars = (link: HTMLElement) => [...link.querySelectorAll<HTMLElement>('.fill')].map((bar) => bar.style.width);
const text = (element: HTMLElement) => element.textContent!.replace(/\s+/g, ' ').trim();

/** Six categories and more with spending, to have an "Otras". */
const many = () =>
  seed({
    movements: NAMES.map((name, i) => row(name.toLowerCase(), 800 - i * 100)),
    spent: Object.fromEntries(NAMES.map((name, i) => [`${JANUARY}|${name.toLowerCase()}`, 800 - i * 100])),
  });

/** The app is seen again, long enough after the last read for that to read anew. */
function seenAgain() {
  vi.setSystemTime(Date.now() + 30_000);
  return document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-20T12:00:00-04:00'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the charts tab', () => {
  it('is the second of four in the menu, with its title and three cards', async () => {
    await setup();
    const links = within(screen.getByRole('navigation')).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(['Inicio', 'Gráficas', 'Cuentas', 'Ajustes']);
    expect(navLink('Gráficas')).toHaveAttribute('aria-current', 'page');
    expect(heading()).toHaveTextContent('Gráficas');
    await waitFor(() => expect(document.title).toBe('Gráficas · Mis gastos'));
    for (const name of [RING, BARS, BOTH]) {
      expect(within(card(name)).getByRole('heading', { level: 3, name })).toBeInTheDocument();
    }
  });

  const spendingCards = () => [RING, BARS].filter((name) => screen.queryByRole('region', { name }));
  const reads = (db: Db, name: string) => db.names().filter((n) => n === name).length;

  it('says that nothing was spent instead of the charts', async () => {
    const { db } = await setup({ spent: {}, movements: [] });
    expect(screen.getByText('Todavía no hay gastos en enero.')).toBeInTheDocument();
    await waitFor(() => expect(reads(db, 'fin_month_comparison')).toBe(1));
    await act(async () => {});
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(reads(db, 'fin_month_top')).toBe(0);
  });

  it.each([
    ['held movements', { held: 2 }],
    ['dollars without a rate', { missingRate: true }],
  ])('says in one sentence that nothing counts, with only %s', async (_, extra) => {
    const { db } = await setup({ spent: {}, movements: [], ...extra });
    expect(screen.getByText('No hay gastos contados en enero.')).toBeInTheDocument();
    expect(screen.queryByText(/Todavía no hay gastos/)).not.toBeInTheDocument();
    await act(async () => {});
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(reads(db, 'fin_month_top')).toBe(0);
  });

  it.each([
    ['Todavía no hay gastos en enero.', {}],
    ['No hay gastos contados en enero.', { held: 1 }],
  ])('still compares with the previous month under "%s"', async (sentence, extra) => {
    await setup({ spent: {}, movements: [row('comida', 300, { occurred_on: '2026-12-10' })], ...extra });
    expect(await screen.findByRole('region', { name: BOTH })).toHaveTextContent('en diciembre, a esta altura, RD$ 300.00');
    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(spendingCards()).toEqual([]);
  });

  it('says when the comparison of an empty month could not be read', async () => {
    await setup({ spent: {}, movements: [] }, { prepare: (db) => db.fail('fin_month_comparison') });
    const both = await screen.findByRole('region', { name: BOTH });
    expect(within(both).getByRole('alert')).toHaveTextContent('No se pudo cargar esta gráfica.');
  });

  it('gives the notice in the comparison when only the previous month lacks a rate', async () => {
    await setup({
      rates: {},
      movements: [row('comida', 500), row('comida', 20, { currency: 'USD', occurred_on: '2026-12-10' })],
    });
    const notice = await within(card(BOTH)).findByText('Hay montos en dólares sin contar.');
    expect(within(card(BOTH)).getByRole('link', { name: 'Escribe la tasa del dólar' })).toHaveAttribute('href', '/ajustes');
    expect(screen.getAllByText('Hay montos en dólares sin contar.')).toEqual([notice]);
  });

  it('gives it only once when Inicio gives it too', async () => {
    await setup({
      rates: {},
      missingRate: true,
      movements: [row('comida', 500), row('comida', 20, { currency: 'USD', occurred_on: '2026-12-10' })],
    });
    await within(card(BOTH)).findAllByRole('link');
    expect(screen.getAllByText('Hay montos en dólares sin contar.')).toHaveLength(1);
    expect(within(card(BOTH)).queryByText('Hay montos en dólares sin contar.')).not.toBeInTheDocument();
  });

  it('gives the notice of Inicio about dollars without a rate', async () => {
    await setup({ missingRate: true });
    expect(screen.getByText('Hay montos en dólares sin contar.')).toBeInTheDocument();
    expect(main().getByRole('link', { name: 'Escribe la tasa del dólar' })).toHaveAttribute('href', '/ajustes');
  });
});

describe('where most was spent', () => {
  it('lists each part with amount and percentage, and the total in the middle', async () => {
    const { db } = await setup();
    await drawn('Comida');
    expect(db.calls.find((c) => c.name === 'fin_month_top')!.args).toEqual({ p_month: JANUARY, p_top: 5 });
    expect(rows(RING).map(text)).toEqual(['Comida RD$ 500.00 67 %', 'Transporte RD$ 250.00 33 %']);
    expect(rows(RING)[0]).toHaveAttribute('href', '/categoria/comida');
    expect(ringCard().getByText('Gastos').parentElement).toHaveTextContent('RD$ 750.00');
    expect(card(RING).querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(parts().map((p) => p.style.fill)).toEqual(['var(--chart-1)', 'var(--chart-2)']);
    expect(ringCard().queryByText('Otras')).not.toBeInTheDocument();
  });

  it('names the refunds that are not in the ring, and promises nothing about Inicio', async () => {
    await setup();
    await drawn('Comida');
    expect(ringCard().getByText(/devoluciones/).textContent).toBe(
      'En otras categorías, las devoluciones superaron los gastos por RD$ 40.00.',
    );
    expect(card(RING)).not.toHaveTextContent('Inicio');
  });

  it('names by how much refunds passed the purchases, not all that was refunded', async () => {
    await setup({ movements: [row('comida', 500), row('salud', 100), row('salud', 150, { type: 'refund' })] });
    await drawn('Comida');
    expect(ringCard().getByText(/devoluciones/).textContent).toBe(
      'En otras categorías, las devoluciones superaron los gastos por RD$ 50.00.',
    );
  });

  it('says nothing of refunds without them', async () => {
    await setup(many());
    await drawn('Comida');
    expect(ringCard().queryByText(/devoluciones/)).not.toBeInTheDocument();
  });

  it('gathers the rest in "Otras", with the amount of the database and how many they are', async () => {
    await setup(many());
    await drawn('Comida');
    expect(rows(RING)).toHaveLength(5);
    const others = ringCard().getByText('Otras').closest('li')!;
    expect(text(others)).toBe('Otras 3 categorías RD$ 600.00 17 %');
    expect(within(others).queryByRole('link')).not.toBeInTheDocument();
    expect(parts()).toHaveLength(6);
    expect(parts()[5]!.style.fill).toBe('var(--tile-strong)');
  });

  it('draws a single part as a whole ring without a gap', async () => {
    await setup({ movements: [row('comida', 500)] });
    await drawn('Comida');
    expect(parts()).toHaveLength(1);
    expect(parts()[0]).not.toHaveClass('apart');
    expect(parts()[0]!.getAttribute('d')!.match(/M/g)).toHaveLength(2);
    expect(rows(RING).map(text)).toEqual(['Comida RD$ 500.00 100 %']);
  });

  it('says when only refunds are left to draw', async () => {
    await setup({ movements: [row('salud', 40, { type: 'refund' })] });
    expect(await ringCard().findByText('No hay gastos que dibujar en el anillo.')).toBeInTheDocument();
    expect(card(RING).querySelector('svg')).toBeNull();
    expect(ringCard().queryByText(/devoluciones/)).not.toBeInTheDocument();
  });

  it.each(['hovering', 'focusing'])('highlights the part of a row by %s it', async (way) => {
    focusVisible(true);
    await setup();
    const link = await drawn('Transporte');
    const on = () => (way === 'hovering' ? fireEvent.mouseEnter(link.closest('li')!) : act(() => link.focus()));
    const off = () => (way === 'hovering' ? fireEvent.mouseLeave(link.closest('li')!) : act(() => link.blur()));
    on();
    expect(parts()[0]).toHaveClass('faded');
    expect(parts()[1]).not.toHaveClass('faded');
    off();
    expect(parts()[0]).not.toHaveClass('faded');
  });

  it('highlights nothing for a focus that is not shown, as after a tap', async () => {
    focusVisible(false);
    await setup();
    const link = await drawn('Transporte');
    act(() => link.focus());
    expect(parts()[0]).not.toHaveClass('faded');
    expect(link.closest('li')).not.toHaveClass('active');
  });

  it('keeps the highlight of the focused row when the mouse leaves another', async () => {
    focusVisible(true);
    await setup();
    const focused = await drawn('Transporte');
    const other = await drawn('Comida');
    act(() => focused.focus());
    fireEvent.mouseEnter(other.closest('li')!);
    expect(parts()[1]).toHaveClass('faded');
    fireEvent.mouseLeave(other.closest('li')!);
    expect(parts()[1]).not.toHaveClass('faded');
    expect(parts()[0]).toHaveClass('faded');
    expect(focused.closest('li')).toHaveClass('active');
  });

  it('highlights the row of a part, and opens its category on a click', async () => {
    const { user } = await setup();
    const link = await drawn('Transporte');
    fireEvent.pointerEnter(parts()[1]!);
    expect(link.closest('li')).toHaveClass('active');
    fireEvent.pointerLeave(parts()[1]!);
    expect(link.closest('li')).not.toHaveClass('active');
    await user.click(parts()[1]!);
    expect(window.location.pathname).toBe('/categoria/transporte');
  });

  it('opens nothing from the part of "Otras"', async () => {
    const { user } = await setup(many());
    await drawn('Comida');
    await user.click(parts()[5]!);
    expect(window.location.pathname).toBe('/graficas');
  });
});

describe('spending by category', () => {
  it('lists those with spending or budget, longest first, on one scale', async () => {
    await setup();
    expect(rows(BARS).map((l) => l.getAttribute('href'))).toEqual(
      ['comida', 'transporte', 'casa', 'viajes', 'salud'].map((id) => `/categoria/${id}`),
    );
    const [food, ride, home, trips, health] = rows(BARS) as [HTMLElement, HTMLElement, HTMLElement, HTMLElement, HTMLElement];
    // The largest of spending and budget is the whole width.
    expect(bars(food)).toEqual(['50%']);
    expect(bars(ride)).toEqual(['25%']);
    expect(bars(health)).toEqual([]);
    expect(text(food)).toContain('RD$ 500.00 de RD$ 400.00');
    expect(text(ride)).not.toContain(' de ');
    expect(text(health)).toContain('−RD$ 40.00');
    expect(food.querySelector<HTMLElement>('.mark')!.style.getPropertyValue('--at')).toBe('40%');
    expect(home.querySelector<HTMLElement>('.mark')!.style.getPropertyValue('--at')).toBe('100%');
    expect(trips.querySelector('.mark')).not.toBeNull();
    expect(ride.querySelector('.mark')).toBeNull();
    expect(within(card(BARS)).getAllByText('La raya marca el presupuesto.')).toHaveLength(1);
  });

  it('says with words that a budget was exceeded', async () => {
    await setup();
    expect(rows(BARS)[0]).toHaveTextContent('Te pasaste del presupuesto');
    expect(rows(BARS)[1]).not.toHaveTextContent('pasaste');
  });

  it('links what has no category, and explains no mark without budgets', async () => {
    await setup({ budgets: {}, spent: { [`${JANUARY}|null`]: 100 }, movements: [row(null, 100)] });
    expect(rows(BARS)[0]).toHaveAttribute('href', '/categoria/sin-categoria');
    expect(screen.queryByText('La raya marca el presupuesto.')).not.toBeInTheDocument();
    expect(await drawn('Sin categoría')).toHaveAttribute('href', '/categoria/sin-categoria');
  });
});

describe('this month and the previous one', () => {
  const both = (name = BOTH) => within(card(name));

  it('keeps each amount of the sentence with its currency', async () => {
    await setup();
    const sentence = await both().findByText(/^Hasta el día 20 llevas/);
    expect(sentence.textContent).toContain('llevas RD$\u00a0710.00;');
    expect(sentence.textContent).toContain('altura, RD$\u00a0300.00.');
  });

  it('compares up to the same day, with a legend and both amounts in each row', async () => {
    await setup();
    expect(
      await both().findByText('Hasta el día 20 llevas RD$ 710.00; en diciembre, a esta altura, RD$ 300.00.'),
    ).toBeInTheDocument();
    expect(within(both().getByRole('list', { name: 'Colores' })).getAllByRole('listitem').map(text)).toEqual([
      'Enero',
      'Diciembre',
    ]);
    const food = rows(BOTH)[0]!;
    expect(food).toHaveAttribute('href', '/categoria/comida');
    expect(text(food)).toBe('Comida Enero: RD$ 500.00 Diciembre: RD$ 300.00');
    // One scale over both months.
    expect(bars(food)).toEqual(['100%', '60%']);
    const health = rows(BOTH).find((l) => l.textContent!.startsWith('Salud'))!;
    expect(text(health)).toContain('Enero: −RD$ 40.00');
    expect(bars(health)).toEqual([]);
    // 900 spent after that day is not compared, nor shown.
    expect(card(BOTH)).not.toHaveTextContent(/900|1,200/);
  });

  it.each([
    ['on the last day of the month', '2027-01-31T12:00:00-04:00'],
    ['once the month is over', '2027-02-03T12:00:00-04:00'],
  ])('compares whole months %s', async (_, now) => {
    vi.setSystemTime(new Date(now));
    const { user } = await setup();
    if (now.startsWith('2027-02')) {
      await user.click(screen.getByRole('button', { name: 'Mes anterior' }));
    }
    const title = now.startsWith('2027-02') ? 'Enero y diciembre' : BOTH;
    await waitFor(() => expect(card(title)).toBeInTheDocument());
    expect(
      await both(title).findByText('En enero gastaste RD$ 710.00; en diciembre, RD$ 1,200.00.'),
    ).toBeInTheDocument();
  });
});

describe('reading the two charts', () => {
  const READS = [
    ['fin_month_top', RING, BOTH],
    ['fin_month_comparison', BOTH, RING],
  ] as const;

  it.each(READS)('a failure of %s stays in its card, and can be tried again', async (name, broken, other) => {
    const { user } = await setup(undefined, { prepare: (db) => db.fail(name) });
    expect(await within(card(broken)).findByRole('alert')).toHaveTextContent('No se pudo cargar esta gráfica.');
    await waitFor(() => expect(within(card(other)).getAllByRole('link').length).toBeGreaterThan(0));
    expect(rows(BARS).length).toBeGreaterThan(0);
    await user.click(within(card(broken)).getByRole('button', { name: 'Volver a intentar' }));
    expect(card(broken)).toHaveFocus();
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('keeps old charts and says so', async () => {
    const { db, user } = await setup();
    await drawn('Comida');
    db.fail('fin_month_top');
    await act(async () => void seenAgain());
    expect(await ringCard().findByRole('alert')).toHaveTextContent('Esta gráfica puede estar desactualizada.');
    expect(rows(RING).length).toBeGreaterThan(0);
    await user.click(ringCard().getByRole('button', { name: 'Volver a intentar' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('never shows the answer of another month, however late it comes', async () => {
    const { db, user } = await setup();
    await drawn('Comida');
    const held = db.hold('fin_month_top');
    await user.click(screen.getByRole('button', { name: 'Mes anterior' }));
    await waitFor(() => expect(ringCard().getByRole('status')).toBeInTheDocument());
    expect(ringCard().queryByRole('link')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mes siguiente' }));
    await waitFor(() => expect(held.waiting()).toBe(2));
    await act(async () => held.release(1));
    await drawn('Transporte');
    await act(async () => held.release(0));
    expect(ringCard().getByRole('link', { name: /Transporte/ })).toBeInTheDocument();
  });
});

describe('while the charts are read anew', () => {
  const readAgain = () => act(async () => void seenAgain());
  const pause = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 500))));
  const saying = () => screen.queryAllByText('Actualizando…');

  it('says so in both cards if it takes long, announcing it once', async () => {
    const { db } = await setup();
    await drawn('Comida');
    await within(card(BOTH)).findAllByRole('link');
    const top = db.hold('fin_month_top');
    const comparison = db.hold('fin_month_comparison');
    await readAgain();
    await waitFor(() => expect(top.waiting()).toBe(1));
    // Not at once: a normal refresh is over before.
    expect(saying()).toEqual([]);
    await waitFor(() => expect(saying()).toHaveLength(2));
    expect(saying().filter((s) => s.closest('[aria-live]'))).toHaveLength(1);
    await act(async () => {
      top.stop();
      comparison.stop();
    });
    expect(saying()).toEqual([]);
  });

  it('says nothing when the answers come at once', async () => {
    await setup();
    await drawn('Comida');
    await readAgain();
    await pause();
    expect(saying()).toEqual([]);
  });

  it('fades no part once the highlighted category is gone', async () => {
    const { db } = await setup();
    const link = await drawn('Transporte');
    fireEvent.mouseEnter(link.closest('li')!);
    expect(parts()[0]).toHaveClass('faded');
    db.movements.splice(1, 1);
    await readAgain();
    await waitFor(() => expect(ringCard().queryByRole('link', { name: /Transporte/ })).not.toBeInTheDocument());
    for (const part of parts()) expect(part).not.toHaveClass('faded');
  });
});

describe('going into a category from the charts', () => {
  let y = 0;
  let brought = vi.fn();
  let below = false;
  /** How far down the page goes. */
  let limit = Infinity;
  const width = window.innerWidth;

  beforeEach(() => {
    y = 0;
    below = false;
    limit = Infinity;
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
    vi.spyOn(window, 'scrollTo').mockImplementation(((_: number, top: number) => {
      y = Math.min(top, limit);
    }) as typeof window.scrollTo);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(0, below ? 2000 : 100, 300, 44),
    );
    brought = vi.fn();
    Element.prototype.scrollIntoView = brought;
  });
  afterEach(() => {
    window.innerWidth = width;
    document.documentElement.style.scrollPaddingBottom = '';
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  const scrolled = (top: number) => {
    y = top;
    fireEvent.scroll(window);
  };
  const back = () => act(async () => window.history.back());

  it.each([
    ['Back', back],
    ['the menu', async () => userEvent.click(navLink('Gráficas'))],
  ])('returns by %s to the same place and row, with everything already drawn', async (_, leave) => {
    const { db, user } = await setup();
    await drawn('Comida');
    await within(card(BOTH)).findAllByRole('link');
    scrolled(900);
    await user.click(rows(BOTH)[0]!);
    expect(window.location.pathname).toBe('/categoria/comida');
    expect(navLink('Inicio')).toHaveAttribute('aria-current', 'true');
    scrolled(0);

    const top = db.hold('fin_month_top');
    const comparison = db.hold('fin_month_comparison');
    await leave();
    await waitFor(() => expect(heading()).toHaveTextContent('Gráficas'));
    expect(y).toBe(900);
    // The row that was used, not the first of that category.
    await waitFor(() => expect(rows(BOTH)[0]).toHaveFocus());
    expect(rows(RING).length).toBeGreaterThan(0);
    await act(async () => {
      top.stop();
      comparison.stop();
    });
  });

  it('does not move for a part of the ring, though its row is out of sight', async () => {
    const { user } = await setup();
    await drawn('Comida');
    scrolled(50);
    await user.click(parts()[0]!);
    below = true;
    await back();
    await waitFor(() => expect(heading()).toHaveTextContent('Gráficas'));
    expect(y).toBe(50);
    await waitFor(() => expect(ringCard().getByRole('heading', { name: RING })).toHaveFocus());
    expect(brought).not.toHaveBeenCalled();
  });

  /** Opens a category from a row near the bottom of a window 768 high, and comes back. */
  async function lowRow(window_: number, reachable: number) {
    window.innerWidth = window_;
    document.documentElement.style.scrollPaddingBottom = '110px';
    const { user } = await setup();
    await drawn('Comida');
    scrolled(900);
    await user.click(rows(BARS)[0]!);
    vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(() => new DOMRect(0, 700, 300, 44));
    limit = reachable;
    await back();
    await waitFor(() => expect(heading()).toHaveTextContent('Gráficas'));
    await waitFor(() => expect(rows(BARS)[0]).toHaveFocus());
  }

  it('does not move a low row once the position is restored', async () => {
    await lowRow(390, Infinity);
    expect(y).toBe(900);
    expect(brought).not.toHaveBeenCalled();
  });

  it.each([
    ['under the floating bar of a phone', 390, 1],
    ['on a wide screen, which has no bar', 1024, 0],
  ])('when the position cannot be restored, brings into view only a row %s', async (_, width_, times) => {
    await lowRow(width_, 100);
    expect(brought).toHaveBeenCalledTimes(times);
  });

  it('keeps apart the places of Inicio and of the charts', async () => {
    const { user } = await setup(undefined, { path: '/' });
    scrolled(640);
    await user.click(navLink('Gráficas'));
    expect(y).toBe(0);
    await drawn('Comida');
    scrolled(300);
    await user.click(rows(BARS)[0]!);
    await back();
    await waitFor(() => expect(heading()).toHaveTextContent('Gráficas'));
    expect(y).toBe(300);
    await user.click(navLink('Inicio'));
    await user.click(main().getByRole('link', { name: /^Comida/ }));
    await back();
    await waitFor(() => expect(heading()).toHaveTextContent('Inicio'));
    expect(y).toBe(0);
  });
});
