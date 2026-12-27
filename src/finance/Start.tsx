import { ErrorText } from '@/finance/fields';
import { useSave } from '@/finance/useSave';

/** For an account without categories: creates the common ones, "Deudas" among them. */
export function Start() {
  const { busy, error, save } = useSave();

  return (
    <div className="card stack">
      <p>Empieza con categorías comunes, como comida y transporte; luego puedes cambiarlas.</p>
      <ErrorText>{error}</ErrorText>
      <button className="button large" type="button" disabled={busy} onClick={() => void save((api) => api.start())}>
        {busy ? 'Guardando' : 'Empezar'}
      </button>
    </div>
  );
}
