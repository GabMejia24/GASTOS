import { Link } from 'react-router';

/** What is in dollars stays out of the sums while there is no rate to convert it. */
export function MissingRate({ className = 'card' }: { className?: string }) {
  return (
    <div className={`${className} home-notice`}>
      <p>Hay montos en dólares sin contar.</p>
      <Link className="link" to="/ajustes">
        Escribe la tasa del dólar
      </Link>
    </div>
  );
}
