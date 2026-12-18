import type { EntityName, RejectedRow, SessionRow, SetRow } from '@fit/core';
import { exports } from 'cloudflare:workers';

/** Bench press (barbell) uit de seed: range 6–10, stap 2,5 kg, 2 sets. */
export const BENCH = 'c3cc5582-d983-4756-989d-6be611f6088b';
export const SEEDED_EXERCISES = 32;

export const ORIGIN = 'http://localhost';
/** Testsessie die de setup vóór elke test in de database zet (alleen als hash). */
export const TEST_SESSION_TOKEN = 'test-sessie-token';
export const TEST_PASSKEY_ID = 'test-passkey';
export const SESSION_COOKIE_HEADER = `__Host-kt_session=${TEST_SESSION_TOKEN}`;

/** Verzoek zoals de app het stuurt: ingelogd (testsessie) en met de juiste Origin. */
export function call(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('Cookie')) headers.set('Cookie', SESSION_COOKIE_HEADER);
  if (!headers.has('Origin')) headers.set('Origin', ORIGIN);
  return exports.default.fetch(`${ORIGIN}${path}`, { ...init, headers });
}

/** Kaal verzoek: geen cookie en geen Origin, tenzij je ze zelf meegeeft. */
export function rawCall(path: string, init: RequestInit = {}): Promise<Response> {
  return exports.default.fetch(`${ORIGIN}${path}`, init);
}

export async function getJson<T = any>(path: string): Promise<T> {
  const res = await call(path);
  if (res.status !== 200) throw new Error(`${path} → ${res.status}: ${await res.text()}`);
  return (await res.json()) as T;
}

export interface SyncResult {
  cursor: number;
  fullResync: boolean;
  results: Partial<Record<EntityName, { applied: string[]; ignored: string[] }>>;
  serverTime: string;
  rejected: RejectedRow[];
  changes: Record<EntityName, any[]>;
}

export async function sync(
  changes: Partial<Record<EntityName, unknown[]>>,
  since = 0,
): Promise<SyncResult> {
  const res = await call('/api/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ since, changes }),
  });
  if (res.status !== 200) throw new Error(`sync → ${res.status}: ${await res.text()}`);
  return (await res.json()) as SyncResult;
}

/** Tijdstip op 5 jan 2026, 18:mm UTC. */
/**
 * Tijdstempels voor bewerkingen in tests: NA de hernoeming van de seed (migratie 0005,
 * updated_at 2026-11-19T00:00Z), anders verliezen ze terecht via last-write-wins, en ver
 * genoeg in het verleden om nooit als "klok in de toekomst" geweigerd te worden.
 */
export const T = (minute: number) => new Date(Date.UTC(2026, 10, 19, 1, minute)).toISOString();

export function sessionRow(
  id: string,
  startedAt: string,
  over: Partial<SessionRow> = {},
): SessionRow {
  return {
    id,
    startedAt,
    templateDayId: null,
    note: null,
    updatedAt: startedAt,
    deletedAt: null,
    ...over,
  };
}

export function setRow(over: Partial<SetRow> & Pick<SetRow, 'id' | 'sessionId'>): SetRow {
  return {
    exerciseId: BENCH,
    setNumber: 1,
    isWarmup: false,
    weightKg: 30,
    reps: 8,
    rir: null,
    note: null,
    range: { min: 6, max: 10 },
    updatedAt: T(0),
    deletedAt: null,
    ...over,
  };
}

export interface TargetsResponse {
  targets: { setNumber: number; targetWeightKg: number | null; reason: string; line: string }[];
}

export async function benchTargets(): Promise<(number | null)[]> {
  const body = await getJson<TargetsResponse>(`/api/exercises/${BENCH}/targets`);
  return body.targets.map((t) => t.targetWeightKg);
}

/** De ruwe rij zoals de server ze nu bewaart (ook als ze verwijderd is). */
export async function storedSet(id: string): Promise<SetRow | undefined> {
  const { changes } = await sync({}, 0);
  return changes.sets.find((s) => s.id === id);
}
