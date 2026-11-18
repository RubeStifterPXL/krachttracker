import { randomToken, sha256Hex } from './crypto';

/**
 * `__Host-`: de browser aanvaardt de cookie alleen met Secure, Path=/ en zonder Domain,
 * dus een subdomein of een http-pagina kan ze nooit zetten of overschrijven.
 */
// Unieke namen ("kt" = krachttracker): cookies op localhost gelden voor ALLE poorten, dus
// een generieke naam als "session" botst met andere lokale projecten.
// __Host-: de browser dwingt Secure, Path=/ en geen Domain af.
export const SESSION_COOKIE = '__Host-kt_session';
export const ENROLL_COOKIE = '__Host-kt_enroll';

export const SESSION_TTL_SECONDS = 365 * 24 * 60 * 60;
export const ENROLL_GRANT_TTL_SECONDS = 15 * 60;
/** Een sessie die gebruikt wordt, schuift hooguit één keer per dag weer een jaar op. */
const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;

/** HttpOnly (geen JavaScript), Secure (alleen https/localhost), SameSite=Strict (geen cross-site). */
export function serializeCookie(name: string, value: string, maxAgeSeconds: number): string {
  return `${name}=${value}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=Strict`;
}

export function clearCookie(name: string): string {
  return serializeCookie(name, '', 0);
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('Cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim() || null;
  }
  return null;
}

const iso = (ms: number) => new Date(ms).toISOString();

export interface Session {
  readonly tokenHash: string;
  readonly passkeyId: string;
  /** Gezet als de sessie net verlengd is: de cookie moet opnieuw meegestuurd worden. */
  readonly refreshedCookie: string | null;
}

/** Maakt een sessie en geeft de Set-Cookie-waarde terug. Alleen de hash wordt bewaard. */
export async function createSession(
  db: D1Database,
  passkeyId: string,
  nowMs: number,
): Promise<string> {
  const token = randomToken();
  await db
    .prepare(
      `INSERT INTO auth_sessions (token_hash, passkey_id, created_at, refreshed_at, expires_at)
       VALUES (?1, ?2, ?3, ?3, ?4)`,
    )
    .bind(await sha256Hex(token), passkeyId, iso(nowMs), iso(nowMs + SESSION_TTL_SECONDS * 1000))
    .run();
  return serializeCookie(SESSION_COOKIE, token, SESSION_TTL_SECONDS);
}

/** De geldige sessie van dit verzoek, of null. Verlengt ze (rollend) als ze gebruikt wordt. */
export async function getSession(
  db: D1Database,
  request: Request,
  nowMs: number,
): Promise<Session | null> {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = await sha256Hex(token);

  const row = await db
    .prepare(
      `SELECT s.passkey_id, s.refreshed_at
       FROM auth_sessions s JOIN passkeys p ON p.id = s.passkey_id
       WHERE s.token_hash = ?1 AND s.expires_at > ?2`,
    )
    .bind(tokenHash, iso(nowMs))
    .first<{ passkey_id: string; refreshed_at: string }>();
  if (!row) return null;

  let refreshedCookie: string | null = null;
  if (nowMs - Date.parse(row.refreshed_at) > REFRESH_AFTER_MS) {
    await db
      .prepare('UPDATE auth_sessions SET refreshed_at = ?2, expires_at = ?3 WHERE token_hash = ?1')
      .bind(tokenHash, iso(nowMs), iso(nowMs + SESSION_TTL_SECONDS * 1000))
      .run();
    refreshedCookie = serializeCookie(SESSION_COOKIE, token, SESSION_TTL_SECONDS);
  }
  return { tokenHash, passkeyId: row.passkey_id, refreshedCookie };
}

export async function deleteSession(db: D1Database, tokenHash: string): Promise<void> {
  await db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?1').bind(tokenHash).run();
}

/** Maakt een grant voor precies één registratie en geeft de Set-Cookie-waarde terug. */
export async function createEnrollGrant(db: D1Database, nowMs: number): Promise<string> {
  const token = randomToken();
  await db
    .prepare('INSERT INTO enroll_grants (token_hash, expires_at) VALUES (?1, ?2)')
    .bind(await sha256Hex(token), iso(nowMs + ENROLL_GRANT_TTL_SECONDS * 1000))
    .run();
  return serializeCookie(ENROLL_COOKIE, token, ENROLL_GRANT_TTL_SECONDS);
}

/** Hash van een geldige, ongebruikte grant in dit verzoek, of null. */
export async function getEnrollGrant(
  db: D1Database,
  request: Request,
  nowMs: number,
): Promise<string | null> {
  const token = readCookie(request, ENROLL_COOKIE);
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await db
    .prepare(
      'SELECT 1 AS ok FROM enroll_grants WHERE token_hash = ?1 AND used_at IS NULL AND expires_at > ?2',
    )
    .bind(tokenHash, iso(nowMs))
    .first();
  return row ? tokenHash : null;
}
