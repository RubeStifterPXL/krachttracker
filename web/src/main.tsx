import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { getDb } from './data/app-data';
import { getActiveSessionId } from './data/store';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root ontbreekt');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

/**
 * Service worker (alleen in de gebouwde app, niet in `npm run dev`). Een nieuwe versie neemt
 * meteen over (skipWaiting + clients.claim). Loopt er geen training, dan herladen we meteen;
 * loopt er wel een, dan toont de app een melding en kies je zelf wanneer (geen set verloren:
 * die staan al lokaal, maar een half ingevuld veld zou weg zijn).
 */
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const hadController = navigator.serviceWorker.controller !== null;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return; // eerste installatie: niets te vervangen
    void (async () => {
      if (await getActiveSessionId(await getDb())) window.dispatchEvent(new Event('kt-update'));
      else location.reload();
    })();
  });
  void navigator.serviceWorker.register('/sw.js', { scope: '/' });
}
