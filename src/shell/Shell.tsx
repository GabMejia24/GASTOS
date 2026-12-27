import { type MouseEvent, useEffect, useLayoutEffect, useRef } from 'react';
import { Link, Outlet, useLocation, useNavigationType } from 'react-router';
import { useAuth } from '@/auth/AuthProvider';
import { BAD_LINK, NOT_CHANGED } from '@/auth/messages';
import { useFinance, useStaleNotice } from '@/finance/FinanceProvider';
import { Icon, type IconName } from '@/ui/icons';

const SECTIONS: { to: string; label: string; icon: IconName }[] = [
  { to: '/', label: 'Inicio', icon: 'navInicio' },
  { to: '/graficas', label: 'Gráficas', icon: 'navGraficas' },
  { to: '/cuentas', label: 'Cuentas', icon: 'navCuentas' },
  { to: '/ajustes', label: 'Ajustes', icon: 'navAjustes' },
];

/** The screens with rows that open a category. */
const LISTS = ['/', '/graficas'];

const rowsTo = (path: string) =>
  [...document.querySelectorAll<HTMLElement>('main a')].filter((a) => a.getAttribute('href')?.endsWith(path));

/**
 * After following a link, and on entering a category however it is reached, starts the new
 * screen at the top with focus on its heading. Coming back to Inicio from a category, by
 * whatever way, or to Gráficas when it was opened from there, is returning: to where the
 * screen was, with focus on the row that was used.
 *
 * What it returns notes which row or part opens a category, before the screen goes.
 */
function useScreenStart() {
  const { pathname } = useLocation();
  const type = useNavigationType();
  const previous = useRef(pathname);
  /** How far down each list was. */
  const positions = useRef<Record<string, number>>({});
  /** The last used to open a category on each list: `nth` of its rows, or -1 for none of them. */
  const used = useRef<Record<string, { to: string; nth: number }>>({});
  /** The list the category on screen was opened from, if from one. */
  const openedFrom = useRef('');
  /** A screen waiting for its focus: the path it was returned from, or '' for a new one. */
  const arrival = useRef<string | null>(null);

  // One layout effect for the position and for listening to it: no scroll event fits in between,
  // and it stops listening before a shorter screen moves the scroll.
  useLayoutEffect(() => {
    const left = previous.current;
    if (left !== pathname) {
      previous.current = pathname;
      const category = pathname.startsWith('/categoria/');
      if (category) openedFrom.current = LISTS.includes(left) ? left : '';
      const back =
        left.startsWith('/categoria/') &&
        (pathname === '/' || (pathname === '/graficas' && (type === 'POP' || openedFrom.current === pathname)));
      // Otherwise going back or forward keeps the browser's own position.
      if (back || type === 'PUSH' || category) {
        window.scrollTo(0, back ? (positions.current[pathname] ?? 0) : 0);
        arrival.current = back ? left : '';
      }
    }
    if (!LISTS.includes(pathname)) return;
    const keep = () => (positions.current[pathname] = window.scrollY);
    keep();
    window.addEventListener('scroll', keep);
    return () => window.removeEventListener('scroll', keep);
  }, [pathname, type]);

  // Later than the scroll: a sheet that goes with the old screen gives the focus away first.
  useEffect(() => {
    const left = arrival.current;
    if (left === null) return;
    arrival.current = null;
    const last = used.current[pathname];
    const nth = last && last.to.endsWith(left) ? last.nth : 0;
    const rows = left ? rowsTo(left) : [];
    const row = rows[nth] ?? rows[0];
    (row ?? document.querySelector<HTMLElement>('main h1'))?.focus({ preventScroll: true });
    // A part of a chart was used, not a row: the screen stays as it was.
    if (!row || nth < 0) return;
    // Where the list was is not always known, such as after reloading inside the category.
    const { top, bottom } = row.getBoundingClientRect();
    // The floating bar covers the bottom, by what the page reserves for it when scrolling.
    const covered = parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0;
    if (top < 0 || bottom > window.innerHeight - covered) row.scrollIntoView?.({ block: 'center' });
  }, [pathname, type]);

  return (event: MouseEvent) => {
    const opener = (event.target as Element).closest('a[href], [data-to]');
    const part = opener?.getAttribute('data-to');
    const to = part ?? opener?.getAttribute('href');
    if (!opener || !to?.includes('/categoria/')) return;
    used.current[pathname] = { to, nth: part ? -1 : rowsTo(to).indexOf(opener as HTMLElement) };
  };
}

export function Shell() {
  const { linkError, accountChanged, dismissNotices } = useAuth();
  const notice = accountChanged ? NOT_CHANGED : linkError ? BAD_LINK : null;
  const { reload } = useFinance();
  const staleNotice = useStaleNotice();
  const noteOpener = useScreenStart();
  // A new section fades in.
  const section = useLocation().pathname.split('/')[1];

  /** A category is part of Inicio, so Inicio stays marked, though it is not the page. */
  function current(to: string) {
    if (to === `/${section}`) return 'page';
    return to === '/' && section === 'categoria' ? 'true' : undefined;
  }

  return (
    <div className="shell">
      <nav className="nav">
        {SECTIONS.map(({ to, label, icon }) => (
          <Link key={to} to={to} aria-current={current(to)}>
            <Icon name={icon} />
            {label}
          </Link>
        ))}
      </nav>
      <main className="screen" onClickCapture={noteOpener}>
        {notice && (
          <div className="card notice">
            <p role="alert">{notice}</p>
            <button className="link" type="button" onClick={dismissNotices}>
              Cerrar aviso
            </button>
          </div>
        )}
        {staleNotice && (
          <div className="card notice">
            <p role="alert">{staleNotice}</p>
            <button className="link" type="button" onClick={() => void reload()}>
              Actualizar
            </button>
          </div>
        )}
        <div className="page" key={section}>
          <Outlet />
        </div>
      </main>
    </div>
  );
}
