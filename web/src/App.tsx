import { useCallback, useEffect, useState } from 'react';
import { authApi, knownLoggedIn } from './auth/api';
import { AccountScreen, LoginScreen } from './auth/AuthScreens';
import { authView, type AuthStatus } from './auth/state';

export function App() {
  const [status, setStatus] = useState<AuthStatus | 'offline' | null>(null);
  const [page, setPage] = useState<'home' | 'account'>('home');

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

  if (view === 'loading') return <main className="auth" aria-busy="true" />;
  if (view !== 'app' && view !== 'app-offline') {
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

  return (
    <main>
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
      <p className="muted">Ingelogd. Loggen van workouts volgt in fase 4.</p>
    </main>
  );
}
