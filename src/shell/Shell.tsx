import { useEffect, useRef } from 'react';
import { NavLink, Outlet, useLocation, useNavigationType } from 'react-router';
import { useAuth } from '@/auth/AuthProvider';
import { BAD_LINK, NOT_CHANGED } from '@/auth/messages';
import { useFinance, useStaleNotice } from '@/finance/FinanceProvider';
import { Icon, type IconName } from '@/ui/icons';

const SECTIONS: { to: string; label: string; icon: IconName }[] = [
  { to: '/', label: 'Inicio', icon: 'navInicio' },
  { to: '/cuentas', label: 'Cuentas', icon: 'navCuentas' },
  { to: '/ajustes', label: 'Ajustes', icon: 'navAjustes' },
];

/** After following a link, starts the new screen at the top with focus on its heading. */
function useScreenStart() {
  const { pathname } = useLocation();
  const type = useNavigationType();
  const previous = useRef(pathname);

  useEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    // Going back or forward keeps the browser's own position.
    if (type !== 'PUSH') return;
    window.scrollTo(0, 0);
    document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });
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

  return (
    <div className="shell">
      <nav className="nav">
        {SECTIONS.map(({ to, label, icon }) => (
          <NavLink key={to} to={to} end={to === '/'}>
            <Icon name={icon} />
            {label}
          </NavLink>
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
