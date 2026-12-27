import { useNavigate } from 'react-router';
import { useAuth } from '@/auth/AuthProvider';
import { Screen } from '@/screens/Screen';

export function SettingsScreen() {
  const { signOut } = useAuth();
  const navigate = useNavigate();

  async function leave() {
    // So the next sign in starts at Inicio.
    await navigate('/', { replace: true });
    signOut();
  }

  return (
    <Screen title="Ajustes">
      <div className="card">
        <button className="button secondary large" type="button" onClick={() => void leave()}>
          Salir de la sesión
        </button>
      </div>
    </Screen>
  );
}
