import { useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';

/**
 * Registers the service worker. Mount it once and outside StrictMode,
 * which would run the registration twice.
 */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW();
  const [postponed, setPostponed] = useState(false);

  if (!needRefresh || postponed) return null;

  return (
    <div className="update" role="status">
      <span>Hay una versión nueva</span>
      <button className="button secondary" type="button" onClick={() => void updateServiceWorker(true)}>
        Actualizar
      </button>
      <button className="link" type="button" onClick={() => setPostponed(true)}>
        Ahora no
      </button>
    </div>
  );
}
