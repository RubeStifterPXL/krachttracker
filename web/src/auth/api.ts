import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import type { AuthStatus } from './state';

/**
 * Dunne laag over /api/auth. Zelfde origin, dus de browser stuurt de sessiecookie en de
 * Origin-header (CSRF-controle) zelf mee. Fouten worden een Error met de servermelding.
 */
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/auth${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...init.headers },
    credentials: 'same-origin',
  });
  const body = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new Error(body.message ?? `Serverfout (${res.status}).`);
  return body as T;
}

const post = <T>(path: string, body: unknown = {}) =>
  request<T>(path, { method: 'POST', body: JSON.stringify(body) });

export interface PasskeyInfo {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
  readonly backedUp: boolean;
  readonly current: boolean;
}

export const authApi = {
  status: () => request<AuthStatus>('/status'),

  async login(): Promise<void> {
    const optionsJSON =
      await post<Parameters<typeof startAuthentication>[0]['optionsJSON']>('/login/options');
    const response = await startAuthentication({ optionsJSON });
    await post('/login/verify', { response });
  },

  redeemCode: (code: string) => post('/enroll/redeem', { code }),
  /** Ingewisselde code laten vallen: wist de enroll-cookie, terug naar inloggen. */
  cancelEnroll: () => post('/enroll/cancel'),

  async register(name: string): Promise<void> {
    const optionsJSON =
      await post<Parameters<typeof startRegistration>[0]['optionsJSON']>('/register/options');
    const response = await startRegistration({ optionsJSON });
    await post('/register/verify', { response, name });
  },

  logout: () => post('/logout'),
  passkeys: () => request<{ registrationOpen: boolean; passkeys: PasskeyInfo[] }>('/passkeys'),
  removePasskey: (id: string) =>
    request(`/passkeys/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  createCode: () => post<{ code: string; expiresAt: string }>('/enroll/code'),
  closeRegistration: (force: boolean) => post('/registration/close', { force }),
};

/** Dit toestel had een sessie bij de laatste geslaagde controle (voor offline openen). */
const KNOWN_KEY = 'auth:known-logged-in';
export const knownLoggedIn = {
  get(): boolean {
    try {
      return localStorage.getItem(KNOWN_KEY) === '1';
    } catch {
      return false;
    }
  },
  set(value: boolean) {
    try {
      if (value) localStorage.setItem(KNOWN_KEY, '1');
      else localStorage.removeItem(KNOWN_KEY);
    } catch {
      // Opslag geblokkeerd: dan gewoon geen offline-start.
    }
  },
};
