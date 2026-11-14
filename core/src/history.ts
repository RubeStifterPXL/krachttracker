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
    s.deletedAt,
  ]);
}

/**
 * Twee VERSIES van dezelfde set (zelfde id): wint `a`?
 * Zelfde regel als `incomingWins` in sync.ts (nieuwste wint; bij gelijke tijd wint een
 * tombstone), aangevuld met een tie-break zodat het resultaat ook bij identieke
 * tijdstempels onafhankelijk is van de aankomstvolgorde.
 */
function versionWins(a: LoggedSet, b: LoggedSet): boolean {
  const ta = time(a.updatedAt);
  const tb = time(b.updatedAt);
  if (ta !== tb) return ta > tb;
  if ((a.deletedAt !== null) !== (b.deletedAt !== null)) return a.deletedAt !== null;
  return fingerprint(a) > fingerprint(b);
}

/** Twee VERSCHILLENDE sets die hetzelfde slot claimen: wint `a`? Nieuwste wint. */
function slotWins(a: LoggedSet, b: LoggedSet): boolean {
  const ta = time(a.updatedAt);
  const tb = time(b.updatedAt);
  if (ta !== tb) return ta > tb;
  return a.id > b.id;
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

/**
 * Laatste versie per id, zonder verwijderde sets. Tombstones worden pas NA de dedup op id
 * weggefilterd: zo kan een oude versie (bv. een retry) een verwijderde set nooit terugbrengen.
 */
function liveById(sets: Iterable<LoggedSet>): LoggedSet[] {
  const byId = new Map<string, LoggedSet>();
  for (const s of sets) {
    const existing = byId.get(s.id);
    if (!existing || versionWins(s, existing)) byId.set(s.id, s);
  }
  return [...byId.values()].filter((s) => s.deletedAt === null);
}

/**
 * Maakt van een willekeurige verzameling gelogde sets één canonieke historie:
 *  1. laatste versie per id (dubbele sync, bewerkingen, tombstones),
 *  2. verwijderde sets eruit,
 *  3. max. één set per slot (sessie, oefening, opwarm/werk, setnummer); nieuwste wint,
 *  4. vaste chronologische volgorde.
 * Het resultaat hangt NIET af van de volgorde of het aantal keer dat sets binnenkomen.
 * Omdat verwijderde sets vóór stap 3 wegvallen, verdringt een tombstone nooit een
 * nieuwe set op hetzelfde slot.
 */
export function canonicalHistory(sets: Iterable<LoggedSet>): LoggedSet[] {
  const bySlot = new Map<string, LoggedSet>();
  for (const s of liveById(sets)) {
    const key = slotKey(s);
    const existing = bySlot.get(key);
    if (!existing || slotWins(s, existing)) bySlot.set(key, s);
  }
  return [...bySlot.values()].sort(compareChronological);
}

/** Levende sets die hetzelfde slot claimen (bv. om in de UI te tonen). */
export function findSlotConflicts(sets: Iterable<LoggedSet>): LoggedSet[][] {
  const groups = new Map<string, LoggedSet[]>();
  for (const s of liveById(sets)) {
    const key = slotKey(s);
    const g = groups.get(key);
    if (g) g.push(s);
    else groups.set(key, [s]);
  }
  return [...groups.values()].filter((g) => g.length > 1).map((g) => g.sort(compareChronological));
}
