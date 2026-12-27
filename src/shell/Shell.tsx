import { useEffect, useLayoutEffect, useRef } from 'react';
import { Link, Outlet, useLocation, useNavigationType } from 'react-router';
import { useAuth } from '@/auth/AuthProvider';
import { BAD_LINK, NOT_CHANGED } from '@/auth/messages';
import { useFinance, useStaleNotice } from '@/finance/FinanceProvider';
import { Icon, type IconName } from '@/ui/icons';

const SECTIONS: { to: string; label: string; icon: IconName }[] = [
  { to: '/', label: 'Inicio', icon: 'navInicio' },
  { to: '/cuentas', label: 'Cuentas', icon: 'navCuentas' },
  { to: '/ajustes', label: 'Ajustes', icon: 'navAjustes' },
];

/**
 * After following a link, and on entering a category however it is reached, starts the new
 * screen at the top with focus on its heading. Coming back to Inicio from a category, by
 * whatever way, is returning: to where the list was, with focus on the category.
 */
function useScreenStart() {
  const { pathname } = useLocation();
  const type = useNavigationType();
  const previous = useRef(pathname);
  /** How far down Inicio was. */
  const homeScroll = useRef(0);
  /** A screen waiting for its focus: the path it was returned from, or '' for a new one. */
  const arrival = useRef<string | null>(null);

  // One layout effect for the position and for listening to it: no scroll event fits in between,
  // and it stops listening before a shorter screen moves the scroll.
  useLayoutEffect(() => {
    const left = previous.current;
    if (left !== pathname) {
      previous.current = pathname;
      const back = pathname === '/' && left.startsWith('/categoria/');
      // Otherwise going back or forward keeps the browser's own position.
      if (back || type === 'PUSH' || pathname.startsWith('/categoria/')) {
        window.scrollTo(0, back ? homeScroll.current : 0);
        arrival.current = back ? left : '';
      }
    }
    if (pathname !== '/') return;
    const keep = () => (homeScroll.current = window.scrollY);
    keep();
    window.addEventListener('scroll', keep);
    return () => window.removeEventListener('scroll', keep);
  }, [pathname, type]);

  // Later than the scroll: a sheet that goes with the old screen gives the focus away first.
  useEffect(() => {
    const left = arrival.current;
    if (left === null) return;
    arrival.current = null;
    const row = left
      ? [...document.querySelectorAll<HTMLElement>('main a')].find((a) => a.getAttribute('href')?.endsWith(left))
      : undefined;
    (row ?? document.querySelector<HTMLElement>('main h1'))?.focus({ preventScroll: true });
    if (!row) return;
    // Where Inicio was is not always known, such as after reloading inside the category.
    const { top, bottom } = row.getBoundingClientRect();
    if (top < 0 || bottom > window.innerHeight) row.scrollIntoView?.({ block: 'center' });
  }, [pathname, type]);
}

export function Shell() {
  const { linkError, accountChanged, dismissNotices } = useAuth();
  const notice = accountChanged ? NOT_CHANGED : linkError ? BAD_LINK : null;
  const { reload } = useFinance();
  const staleNotice = useStaleNotice();
  useScreenStart();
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
      <main className="screen">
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
