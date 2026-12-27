import { useLeave } from '@/auth/useLeave';
import { Screen } from '@/screens/Screen';

export function SettingsScreen() {
  const leave = useLeave();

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
