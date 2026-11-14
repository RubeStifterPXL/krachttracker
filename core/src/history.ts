import type { LoggedSet } from './types';

function time(iso: string): number {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) throw new RangeError(`Ongeldig tijdstip: ${iso}`);
  return t;
}

/** Stabiele serialisatie, alleen gebruikt als laatste tie-break. */
function fingerprint(s: LoggedSet): string {
  return JSON.stringify([
    s.id,
    s.sessionId,
    s.sessionStartedAt,
    s.exerciseId,
    s.setNumber,
    s.isWarmup,
    s.weightKg,
    s.reps,
    s.rir,
    s.note,
    s.range.min,
    s.range.max,
    s.updatedAt,
  ]);
}

/** true als `a` wint van `b` (last-write-wins, volledig deterministisch). */
function wins(a: LoggedSet, b: LoggedSet): boolean {
  const ta = time(a.updatedAt);
  const tb = time(b.updatedAt);
  if (ta !== tb) return ta > tb;
  if (a.id !== b.id) return a.id > b.id;
  return fingerprint(a) > fingerprint(b);
}

function slotKey(s: LoggedSet): string {
  return JSON.stringify([s.sessionId, s.exerciseId, s.isWarmup, s.setNumber]);
}

/** Alleen werksets: de basis voor progressie, PR's en weekvolume. */
export function workingSets(sets: Iterable<LoggedSet>): LoggedSet[] {
  const out: LoggedSet[] = [];
  for (const s of sets) if (!s.isWarmup) out.push(s);
  return out;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareChronological(a: LoggedSet, b: LoggedSet): number {
  return (
    time(a.sessionStartedAt) - time(b.sessionStartedAt) ||
    compareText(a.sessionId, b.sessionId) ||
    compareText(a.exerciseId, b.exerciseId) ||
    // Binnen een oefening: eerst de opwarmsets, dan de werksets.
    Number(b.isWarmup) - Number(a.isWarmup) ||
    a.setNumber - b.setNumber ||
    compareText(a.id, b.id)
  );
}

function dedupeById(sets: Iterable<LoggedSet>): Map<string, LoggedSet> {
  const byId = new Map<string, LoggedSet>();
  for (const s of sets) {
    const existing = byId.get(s.id);
    if (!existing || wins(s, existing)) byId.set(s.id, s);
  }
  return byId;
}

/**
 * Maakt van een willekeurige verzameling gelogde sets één canonieke historie:
 *  1. dedup op id (dubbele sync; nieuwste `updatedAt` wint),
 *  2. max. één set per (sessie, oefening, setnummer),
 *  3. vaste chronologische volgorde.
 * Het resultaat hangt NIET af van de volgorde of het aantal keer dat sets binnenkomen.
 */
export function canonicalHistory(sets: Iterable<LoggedSet>): LoggedSet[] {
  const bySlot = new Map<string, LoggedSet>();
  for (const s of dedupeById(sets).values()) {
    const key = slotKey(s);
    const existing = bySlot.get(key);
    if (!existing || wins(s, existing)) bySlot.set(key, s);
  }
  return [...bySlot.values()].sort(compareChronological);
}

/** Sets (na dedup op id) die dezelfde (sessie, oefening, setnummer) claimen. */
export function findSlotConflicts(sets: Iterable<LoggedSet>): LoggedSet[][] {
  const groups = new Map<string, LoggedSet[]>();
  for (const s of dedupeById(sets).values()) {
    const key = slotKey(s);
    const g = groups.get(key);
    if (g) g.push(s);
    else groups.set(key, [s]);
  }
  return [...groups.values()].filter((g) => g.length > 1).map((g) => g.sort(compareChronological));
}
