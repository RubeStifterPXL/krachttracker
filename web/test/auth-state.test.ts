import { describe, expect, it } from 'vitest';
import {
  authView,
  closeRegistrationPlan,
  registerFailure,
  webauthnErrorMessage,
  type AuthStatus,
} from '../src/auth/state';

const status = (over: Partial<AuthStatus> = {}): AuthStatus => ({
  authenticated: false,
  setupNeeded: false,
  registrationOpen: false,
  canRegister: false,
  ...over,
});

describe('welk scherm', () => {
  it('nog aan het laden', () => {
    expect(authView(null, false)).toBe('loading');
  });

  it('ingelogd → app', () => {
    expect(authView(status({ authenticated: true }), false)).toBe('app');
  });

  it('niet ingelogd → login; zonder passkeys → eerste setup', () => {
    expect(authView(status(), true)).toBe('login');
    expect(authView(status({ setupNeeded: true, registrationOpen: true }), false)).toBe('setup');
  });

  it('code ingewisseld (canRegister zonder sessie) → registreren', () => {
    expect(authView(status({ registrationOpen: true, canRegister: true }), false)).toBe('register');
  });

  it('offline (kelderzaal) en eerder ingelogd → gewoon de app, niet buitengesloten', () => {
    expect(authView('offline', true)).toBe('app-offline');
  });

  it('offline en nooit ingelogd op dit toestel → login met offline-melding', () => {
    expect(authView('offline', false)).toBe('login-offline');
  });
});

describe('registratie sluiten', () => {
  it('met minstens 2 passkeys gewoon sluiten', () => {
    expect(closeRegistrationPlan(2)).toEqual({ allowed: true, force: false, warning: null });
  });

  it('met 1 passkey alleen met een bewuste force en een duidelijke waarschuwing', () => {
    const plan = closeRegistrationPlan(1);
    expect(plan.force).toBe(true);
    expect(plan.warning).toMatch(/1 passkey/);
  });
});

describe('foutmeldingen van de passkey-dialoog', () => {
  it('geannuleerd of time-out → rustige melding', () => {
    expect(webauthnErrorMessage(new DOMException('x', 'NotAllowedError'))).toMatch(/geannuleerd/i);
  });

  it('passkey bestaat al op dit toestel', () => {
    expect(webauthnErrorMessage(new DOMException('x', 'InvalidStateError'))).toMatch(
      /al een passkey/i,
    );
  });

  it('servermelding wordt getoond zoals ze is', () => {
    expect(webauthnErrorMessage(new Error('Te veel pogingen. Probeer het later opnieuw.'))).toBe(
      'Te veel pogingen. Probeer het later opnieuw.',
    );
  });

  it('netwerkfout → geen verbinding', () => {
    expect(webauthnErrorMessage(new TypeError('Failed to fetch'))).toMatch(/verbinding/i);
  });
});

describe('registreren mislukt: uitweg naar inloggen', () => {
  it('InvalidStateError: bestaande passkey → uitleg en een knop naar inloggen', () => {
    const r = registerFailure(new DOMException('x', 'InvalidStateError'));
    expect(r.message).toMatch(/al een passkey/i);
    expect(r.message).toMatch(/Probeer in te loggen met je bestaande passkey/);
    expect(r.offerLogin).toBe(true);
  });

  it('andere fouten: gewone melding, annuleren blijft altijd mogelijk via de vaste knop', () => {
    const r = registerFailure(new DOMException('x', 'NotAllowedError'));
    expect(r.message).toMatch(/geannuleerd/i);
    expect(r.offerLogin).toBe(false);
  });
});
