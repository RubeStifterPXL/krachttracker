import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { authApi, type PasskeyInfo } from './api';
import {
  closeRegistrationPlan,
  registerFailure,
  webauthnErrorMessage,
  type AuthView,
} from './state';

/** Voert een async actie uit met een bezig-vlag en een leesbare foutmelding. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(webauthnErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run };
}

function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <p className="error" role="alert">
      {error}
    </p>
  ) : null;
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

// ── Niet ingelogd ─────────────────────────────────────────────────────────────

/**
 * Na een ingewisselde code. Er is ALTIJD een uitweg terug naar inloggen: die wist de
 * enroll-cookie (anders blijft dit scherm hangen als de passkey niet aangemaakt kan worden,
 * bv. omdat dit toestel al een gesyncte passkey heeft).
 */
function RegisterView({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; offerLogin: boolean } | null>(null);

  const attempt = async (fn: () => Promise<void>, onError = registerFailure) => {
    setBusy(true);
    setFailure(null);
    try {
      await fn();
    } catch (err) {
      setFailure(onError(err));
    } finally {
      setBusy(false);
    }
  };
  const toLogin = () =>
    attempt(
      async () => (await authApi.cancelEnroll(), onDone()),
      (err) => ({ message: webauthnErrorMessage(err), offerLogin: false }),
    );

  return (
    <main className="auth">
      <h1>Passkey registreren</h1>
      <p className="muted">Code aanvaard. Geef dit toestel een naam en maak een passkey aan.</p>
      <label>
        Naam van dit toestel
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="bv. gsm of laptop"
          maxLength={40}
          autoComplete="off"
        />
      </label>
      <button
        className="primary"
        disabled={busy}
        onClick={() => attempt(async () => (await authApi.register(name), onDone()))}
      >
        {busy ? 'Bezig…' : 'Passkey aanmaken'}
      </button>
      <ErrorLine error={failure?.message ?? null} />
      {failure?.offerLogin && (
        <button className="primary" disabled={busy} onClick={() => void toLogin()}>
          Inloggen met bestaande passkey
        </button>
      )}
      <button className="secondary" disabled={busy} onClick={() => void toLogin()}>
        Annuleren / naar inloggen
      </button>
    </main>
  );
}

export function LoginScreen({ view, onDone }: { view: AuthView; onDone: () => void }) {
  const login = useAction();
  const enroll = useAction();
  const [code, setCode] = useState('');

  if (view === 'register') return <RegisterView onDone={onDone} />;

  const offline = view === 'login-offline';
  return (
    <main className="auth">
      <h1>Krachttracker</h1>
      {offline && (
        <p className="error" role="status">
          Geen verbinding. Inloggen kan pas als je weer bereik hebt.
        </p>
      )}

      {view !== 'setup' && (
        <>
          <button
            className="primary"
            disabled={offline || login.busy}
            onClick={() => login.run(async () => (await authApi.login(), onDone()))}
          >
            {login.busy ? 'Bezig…' : 'Inloggen met passkey'}
          </button>
          <ErrorLine error={login.error} />
        </>
      )}

      <Card title={view === 'setup' ? 'Eerste setup' : 'Nieuw toestel'}>
        <p className="muted">
          {view === 'setup'
            ? 'Voer de code in uit npm run reopen-registration.'
            : 'Voer de code in die je op een ingelogd toestel aanmaakte.'}
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void enroll.run(async () => (await authApi.redeemCode(code), onDone()));
          }}
        >
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX"
            autoCapitalize="characters"
            autoComplete="one-time-code"
            spellCheck={false}
            aria-label="Code"
          />
          <button disabled={offline || enroll.busy || code.trim() === ''}>
            {enroll.busy ? 'Bezig…' : 'Code gebruiken'}
          </button>
        </form>
        <ErrorLine error={enroll.error} />
      </Card>
    </main>
  );
}

// ── Ingelogd: account en passkeys ─────────────────────────────────────────────

const dateFmt = new Intl.DateTimeFormat('nl-BE', { dateStyle: 'medium' });
const timeFmt = new Intl.DateTimeFormat('nl-BE', { timeStyle: 'short' });

export function AccountScreen({
  onLoggedOut,
  onBack,
}: {
  onLoggedOut: () => void;
  onBack: () => void;
}) {
  const [data, setData] = useState<{ registrationOpen: boolean; passkeys: PasskeyInfo[] } | null>(
    null,
  );
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [name, setName] = useState('');
  const action = useAction();
  const { run } = action;

  useEffect(() => {
    void run(async () => setData(await authApi.passkeys()));
  }, [run]);

  const count = data?.passkeys.length ?? 0;

  return (
    <main className="auth">
      <button className="link" onClick={onBack}>
        ← Terug
      </button>
      <h1>Account</h1>
      <ErrorLine error={action.error} />

      <Card title={`Passkeys (${count})`}>
        <ul className="list">
          {data?.passkeys.map((p) => (
            <li key={p.id}>
              <div>
                <strong>{p.name}</strong>
                {p.current && <span className="tag">dit toestel</span>}
                <div className="muted small">
                  Sinds {dateFmt.format(new Date(p.createdAt))}
                  {p.backedUp ? ' · gesynct' : ''}
                </div>
              </div>
              {count > 1 && (
                <button
                  className="danger small"
                  disabled={action.busy}
                  onClick={() => {
                    if (!confirm(`Passkey "${p.name}" verwijderen?`)) return;
                    void action.run(async () => {
                      await authApi.removePasskey(p.id);
                      if (p.current) onLoggedOut();
                      else setData(await authApi.passkeys());
                    });
                  }}
                >
                  Verwijderen
                </button>
              )}
            </li>
          ))}
        </ul>
        {count < 2 && data?.registrationOpen && (
          <p className="warn">Registreer minstens 2 passkeys (bv. gsm + laptop) vóór je sluit.</p>
        )}
      </Card>

      {data?.registrationOpen ? (
        <>
          <Card title="Passkey toevoegen op dit toestel">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Naam, bv. laptop"
              maxLength={40}
              aria-label="Naam"
            />
            <button
              disabled={action.busy}
              onClick={() =>
                action.run(async () => {
                  await authApi.register(name);
                  setName('');
                  setData(await authApi.passkeys());
                })
              }
            >
              Passkey toevoegen
            </button>
          </Card>

          <Card title="Ander toestel toevoegen">
            {code ? (
              <>
                <p className="code" aria-label="Code">
                  {code.code}
                </p>
                <p className="muted small">
                  Eenmalig, geldig tot {timeFmt.format(new Date(code.expiresAt))}. Voer ze in op het
                  andere toestel.
                </p>
              </>
            ) : (
              <button
                disabled={action.busy}
                onClick={() => action.run(async () => setCode(await authApi.createCode()))}
              >
                Code aanmaken
              </button>
            )}
          </Card>

          <Card title="Registratie sluiten">
            <p className="muted small">
              Daarna kan niemand nog een passkey toevoegen. Heropenen kan alleen met npm run
              reopen-registration.
            </p>
            <button
              className="danger"
              disabled={action.busy}
              onClick={() => {
                const plan = closeRegistrationPlan(count);
                if (!confirm(plan.warning ?? 'Registratie nu sluiten?')) return;
                void action.run(async () => {
                  await authApi.closeRegistration(plan.force);
                  setCode(null);
                  setData(await authApi.passkeys());
                });
              }}
            >
              Registratie sluiten
            </button>
          </Card>
        </>
      ) : (
        data && <p className="muted">Registratie is gesloten.</p>
      )}

      <button
        className="secondary"
        disabled={action.busy}
        onClick={() => action.run(async () => (await authApi.logout(), onLoggedOut()))}
      >
        Uitloggen
      </button>
    </main>
  );
}
