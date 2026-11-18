import type { EntityName } from './rows';
import type { ValidationIssue } from './types';

/**
 * Waarom de server een gepushte rij weigerde:
 *  - 'clock'      → updated_at/deleted_at ligt te ver in de toekomst. De client corrigeert de
 *                   tijd en synct de rij opnieuw.
 *  - 'validation' → de inhoud is ongeldig en wordt nooit aanvaard. De client toont de rij
 *                   in een zichtbare foutenlijst; ze verdwijnt nooit stil.
 */
export type RejectReason = 'validation' | 'clock';

export interface RejectedRow {
  readonly entity: EntityName;
  /** Positie binnen `changes[entity]` van de push (ook bruikbaar als `id` onleesbaar is). */
  readonly index: number;
  readonly id: string | null;
  readonly reason: RejectReason;
  readonly issues: readonly ValidationIssue[];
}

/** Het deel van het sync-antwoord dat de wachtrij bepaalt. */
export interface SyncOutcome {
  readonly fullResync: boolean;
  /** Klok van de server (canoniek ISO), om "clock"-rijen te corrigeren. */
  readonly serverTime: string;
  readonly rejected: readonly RejectedRow[];
}

export interface OutboxRow {
  readonly id: string;
  readonly updatedAt: string;
  readonly deletedAt: string | null;
  readonly [field: string]: unknown;
}

export interface OutboxEntry {
  readonly entity: EntityName;
  readonly row: OutboxRow;
}

/** Een rij die de server inhoudelijk weigerde; blijft zichtbaar tot de gebruiker ze wegklikt. */
export interface SyncFailure {
  readonly entry: OutboxEntry;
  readonly issues: readonly ValidationIssue[];
}

export interface SyncPlanInput {
  /** Huidige wachtrij (kan sinds het versturen nieuwe of opnieuw bewerkte rijen bevatten). */
  readonly queue: readonly OutboxEntry[];
  /** Precies wat er in deze push verstuurd werd, in die volgorde. */
  readonly sent: readonly OutboxEntry[];
  readonly outcome: SyncOutcome;
  /** Alle lokale rijen; alleen gebruikt bij `fullResync`. */
  readonly localRows: readonly OutboxEntry[];
  /** Klok van de client op het moment van het antwoord. */
  readonly clientNow: string;
  /** Bestaande foutenlijst. */
  readonly failures?: readonly SyncFailure[];
}

export interface SyncPlan {
  /** Nieuwe wachtrij: wat bij de volgende sync gepusht moet worden. */
  readonly queue: OutboxEntry[];
  /** Zichtbare foutenlijst ("validation"). */
  readonly failures: SyncFailure[];
  /** Rijen met gecorrigeerde tijd: ook zo lokaal opslaan. */
  readonly corrected: OutboxEntry[];
  /** servertijd − clienttijd; tel op bij toekomstige tijdstempels. */
  readonly clockOffsetMs: number;
  /** De pull bevat alles; de client neemt hem volledig over. */
  readonly fullResync: boolean;
}

const keyOf = (e: OutboxEntry) => `${e.entity}\u0000${e.row.id}`;
const sameVersion = (a: OutboxEntry, b: OutboxEntry) =>
  keyOf(a) === keyOf(b) &&
  a.row.updatedAt === b.row.updatedAt &&
  a.row.deletedAt === b.row.deletedAt;

/**
 * Huidige tijd volgens de server: lokale klok + het laatst gemeten klokverschil.
 * Gebruik dit voor ELKE nieuwe updatedAt/deletedAt; de client werkt `clockOffsetMs` bij
 * na elke sync (uit `planAfterSync`).
 */
export function syncedNow(localNowMs: number, clockOffsetMs: number): string {
  return new Date(Math.round(localNowMs + clockOffsetMs)).toISOString();
}

/**
 * Tijd voor een "clock"-rij: de echte tijd van de bewerking (lokale tijd + offset), maar
 * nooit later dan serverTime. Een latere tijd zou een oude bewerking onterecht laten winnen
 * van een nieuwere bewerking op een ander toestel (last-write-wins).
 */
function correctClockTime(local: string, offsetMs: number, serverTime: string): string {
  const shifted = new Date(Date.parse(local) + offsetMs).toISOString();
  return shifted < serverTime ? shifted : serverTime;
}

/**
 * Wat de client na een /api/sync-antwoord met zijn wachtrij doet. Puur: de aanroeper
 * schrijft `queue`, `failures` en `corrected` naar IndexedDB.
 */
export function planAfterSync(input: SyncPlanInput): SyncPlan {
  const { queue, sent, outcome, localRows, clientNow } = input;

  const sentByEntity = new Map<EntityName, OutboxEntry[]>();
  for (const e of sent) {
    const list = sentByEntity.get(e.entity) ?? [];
    list.push(e);
    sentByEntity.set(e.entity, list);
  }

  const offsetMs = Date.parse(outcome.serverTime) - Date.parse(clientNow);
  const failures = new Map<string, SyncFailure>();
  for (const f of input.failures ?? []) failures.set(keyOf(f.entry), f);

  const corrected: OutboxEntry[] = [];
  for (const r of outcome.rejected) {
    const entry = sentByEntity.get(r.entity)?.[r.index];
    if (entry === undefined) continue;
    if (r.reason === 'validation') {
      failures.set(keyOf(entry), { entry, issues: r.issues });
    } else {
      const fix = (t: string) => correctClockTime(t, offsetMs, outcome.serverTime);
      corrected.push({
        entity: entry.entity,
        row: {
          ...entry.row,
          updatedAt: fix(entry.row.updatedAt),
          deletedAt: entry.row.deletedAt === null ? null : fix(entry.row.deletedAt),
        },
      });
    }
  }

  // Alles wat verstuurd werd (aanvaard of geweigerd) is afgehandeld, tenzij de rij in de
  // wachtrij ondertussen een nieuwere versie heeft.
  const handled = (e: OutboxEntry) => sent.some((s) => sameVersion(s, e));
  const correctedByKey = new Map(corrected.map((e) => [keyOf(e), e]));
  const next = new Map<string, OutboxEntry>();

  const base = outcome.fullResync ? [...localRows, ...queue] : queue;
  for (const e of base) {
    const k = keyOf(e);
    if (failures.has(k)) continue;
    if (handled(e)) {
      const fixed = correctedByKey.get(k);
      if (fixed !== undefined) next.set(k, fixed);
      else if (outcome.fullResync) next.set(k, e);
      continue;
    }
    // Wachtrij heeft voorrang op de lokale kopie (zelfde of nieuwere versie).
    next.set(k, e);
  }
  for (const [k, e] of correctedByKey) if (!next.has(k) && !failures.has(k)) next.set(k, e);

  return {
    queue: [...next.values()],
    failures: [...failures.values()],
    corrected,
    clockOffsetMs: offsetMs,
    fullResync: outcome.fullResync,
  };
}
