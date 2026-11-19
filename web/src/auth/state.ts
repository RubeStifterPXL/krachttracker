/** Antwoord van GET /api/auth/status. */
export interface AuthStatus {
  readonly authenticated: boolean;
  /** Nog geen enkele passkey: eerste setup met een code uit `npm run reopen-registration`. */
  readonly setupNeeded: boolean;
  readonly registrationOpen: boolean;
  /** Mag dit toestel nu een passkey registreren (sessie of ingewisselde code)? */
  readonly canRegister: boolean;
  readonly passkeyCount?: number;
}

export type AuthView =
  | 'loading'
  | 'app'
  /** Geen verbinding, maar dit toestel was ingelogd: loggen werkt offline, sync volgt later. */
  | 'app-offline'
  | 'login'
  | 'login-offline'
  | 'setup'
  | 'register';

/**
 * Welk scherm de app toont. `status` = 'offline' als /status niet bereikbaar was.
 * `knownLoggedIn` = dit toestel had bij de laatste geslaagde controle een sessie.
 */
export function authView(status: AuthStatus | 'offline' | null, knownLoggedIn: boolean): AuthView {
  if (status === null) return 'loading';
  if (status === 'offline') return knownLoggedIn ? 'app-offline' : 'login-offline';
  if (status.authenticated) return 'app';
  if (status.canRegister) return 'register';
  if (status.setupNeeded) return 'setup';
  return 'login';
}

export const MIN_PASSKEYS_TO_CLOSE = 2;

/** Registratie sluiten: met minder dan 2 passkeys alleen bewust (force) en met waarschuwing. */
export function closeRegistrationPlan(passkeyCount: number): {
  allowed: boolean;
  force: boolean;
  warning: string | null;
} {
  if (passkeyCount >= MIN_PASSKEYS_TO_CLOSE) return { allowed: true, force: false, warning: null };
  return {
    allowed: true,
    force: true,
    warning:
      `Je hebt maar ${passkeyCount} passkey. Verlies je dit toestel, dan kom je alleen nog ` +
      'binnen via npm run reopen-registration. Toch sluiten?',
  };
}

/**
 * Registreren mislukt na een ingewisselde code. Bij InvalidStateError heeft dit toestel al
 * een passkey (bv. door Google Wachtwoordmanager gesynct): dan is inloggen de uitweg.
 */
export function registerFailure(err: unknown): { message: string; offerLogin: boolean } {
  const message = webauthnErrorMessage(err);
  const name = err instanceof Error || err instanceof DOMException ? err.name : '';
  if (name === 'InvalidStateError') {
    return {
      message: `${message} Probeer in te loggen met je bestaande passkey.`,
      offerLogin: true,
    };
  }
  return { message, offerLogin: false };
}

/** Leesbare melding voor een fout uit de passkey-dialoog of de API. */
export function webauthnErrorMessage(err: unknown): string {
  const name = err instanceof Error || err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError' || name === 'AbortError')
    return 'Geannuleerd of verlopen. Probeer opnieuw.';
  if (name === 'InvalidStateError') return 'Dit toestel heeft al een passkey voor deze app.';
  if (name === 'SecurityError') return 'Passkeys werken alleen via https of localhost.';
  if (err instanceof TypeError) return 'Geen verbinding met de server.';
  if (err instanceof Error && err.message) return err.message;
  return 'Er ging iets mis.';
}
