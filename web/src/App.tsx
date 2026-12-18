import { useCallback, useEffect, useState } from 'react';
import { authApi, knownLoggedIn } from './auth/api';
import { AccountScreen, LoginScreen } from './auth/AuthScreens';
import { authView, type AuthStatus } from './auth/state';
import { localErrors, startSync, useLocalErrors, useSyncResult } from './data/app-data';
import { OP_LABEL } from './data/local-errors';
import { Failures, LogScreen } from './log/LogScreen';
import { TemplateEditor } from './templates/TemplateEditor';
import { DataScreen } from './transfer/DataScreen';
import { BatchScreen } from './body/BatchScreen';
import { BodyScreen } from './body/BodyScreen';
import { MeasurementsScreen } from './body/MeasurementsScreen';
import { ExercisesScreen } from './exercises/ExercisesScreen';
import { HistoryScreen } from './stats/HistoryScreen';
import { VolumeScreen } from './stats/VolumeScreen';

export function App() {
  return (
    <>
      <LocalErrors />
      <Screens />
    </>
  );
}

function Screens() {
  const [status, setStatus] = useState<AuthStatus | 'offline' | null>(null);
  const [page, setPage] = useState<
    | 'home'
    | 'account'
    | 'templates'
    | 'log'
    | 'data'
    | 'body'
    | 'measurements'
    | 'batch'
    | 'history'
    | 'volume'
    | 'exercises'
  >('home');

  const refresh = useCallback(
    () =>
      authApi.status().then(
        (s) => {
          knownLoggedIn.set(s.authenticated);
          setStatus(s);
        },
        // Geen bereik (kelderzaal): niet uitloggen, gewoon offline verder.
        () => setStatus('offline'),
      ),
    [],
  );

  useEffect(() => {
    const onOnline = () => void refresh();
    onOnline();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [refresh]);

  const view = authView(status, knownLoggedIn.get());
  const inApp = view === 'app' || view === 'app-offline';

  // Sync draait zolang je in de app zit (ook offline: die haalt in zodra er bereik is).
  useEffect(() => (inApp ? startSync() : undefined), [inApp]);

  if (view === 'loading') return <main className="auth" aria-busy="true" />;
  if (!inApp) {
    return <LoginScreen view={view} onDone={() => void refresh()} />;
  }

  if (page === 'account' && view === 'app') {
    return (
      <AccountScreen
        onBack={() => setPage('home')}
        onLoggedOut={() => {
          knownLoggedIn.set(false);
          setPage('home');
          void refresh();
        }}
      />
    );
  }

  if (page === 'log') return <LogScreen onBack={() => setPage('home')} />;
  if (page === 'templates') return <TemplateEditor onBack={() => setPage('home')} />;
  if (page === 'data') return <DataScreen onBack={() => setPage('home')} />;
  if (page === 'body') return <BodyScreen onBack={() => setPage('home')} />;
  if (page === 'measurements') return <MeasurementsScreen onBack={() => setPage('home')} />;
  if (page === 'batch') return <BatchScreen onBack={() => setPage('home')} />;
  if (page === 'history') return <HistoryScreen onBack={() => setPage('home')} />;
  if (page === 'volume') return <VolumeScreen onBack={() => setPage('home')} />;
  if (page === 'exercises') return <ExercisesScreen onBack={() => setPage('home')} />;

  return (
    <main className="auth">
      <header className="bar">
        <h1>Krachttracker</h1>
        {view === 'app' ? (
          <button className="link" onClick={() => setPage('account')}>
            Account
          </button>
        ) : (
          <span className="muted small">offline</span>
        )}
      </header>
      <UpdateBanner />
      <SyncStatus />
      <Failures />
      <button className="primary" onClick={() => setPage('log')}>
        Training
      </button>
      <button className="secondary" onClick={() => setPage('templates')}>
        Sjablonen
      </button>
      <button className="secondary" onClick={() => setPage('history')}>
        Historie &amp; PR's
      </button>
      <button className="secondary" onClick={() => setPage('volume')}>
        Weekvolume
      </button>
      <button className="secondary" onClick={() => setPage('exercises')}>
        Oefeningen
      </button>
      <button className="secondary" onClick={() => setPage('body')}>
        Lichaam
      </button>
      <button className="secondary" onClick={() => setPage('measurements')}>
        Metingen
      </button>
      <button className="secondary" onClick={() => setPage('batch')}>
        Supplementen
      </button>
      <button className="link" onClick={() => setPage('data')}>
        Gegevens (export / import)
      </button>
    </main>
  );
}

/** Korte toestand van de sync, zodat je in de kelderzaal ziet dat er nog iets wacht. */
function SyncStatus() {
  const r = useSyncResult();
  if (!r) return <p className="muted small">Synchroniseren…</p>;
  if (r.ok) {
    return (
      <p className="muted small">
        Gesynchroniseerd{r.failures > 0 ? ` · ${r.failures} geweigerde wijziging(en)` : ''}
      </p>
    );
  }
  if (r.reason === 'offline')
    return <p className="muted small">Offline: wijzigingen wachten lokaal.</p>;
  if (r.reason === 'unauthorized')
    return <p className="error small">Opnieuw inloggen om te synchroniseren.</p>;
  return <p className="error small">Serverfout ({r.status}); nieuwe poging volgt.</p>;
}

/** Nieuwe versie geïnstalleerd tijdens een lopende training: jij kiest wanneer je herlaadt. */
function UpdateBanner() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const on = () => setShow(true);
    window.addEventListener('kt-update', on);
    return () => window.removeEventListener('kt-update', on);
  }, []);
  if (!show) return null;
  return (
    <section className="card" role="status">
      <p>Nieuwe versie beschikbaar. Je sets zijn al opgeslagen.</p>
      <button className="primary" onClick={() => location.reload()}>
        Herladen
      </button>
    </section>
  );
}

/**
 * Lokale opslagfout (database openen, set opslaan, lezen): blijvend zichtbaar op ELK scherm,
 * met de foutnaam, tot je hem wegklikt. Nooit stil (OFFLINE-BUGS.md punt 4).
 */
function LocalErrors() {
  const list = useLocalErrors();
  if (list.length === 0) return null;
  return (
    <section className="card local-errors" role="alert">
      <h2 className="error">Opslagfout op dit toestel ({list.length})</h2>
      {list.map((e, i) => (
        <p key={`${e.at}-${i}`} className="small">
          <strong>{OP_LABEL[e.op]}</strong>: {e.name}
          {e.message ? ` — ${e.message}` : ''}{' '}
          <span className="muted">({new Date(e.at).toLocaleTimeString('nl-BE')})</span>
        </p>
      ))}
      <button className="small" onClick={() => localErrors.clear()}>
        Wegklikken
      </button>
    </section>
  );
}
