import type { OutboxEntry } from '@fit/core';
import type { LocalOp } from './local-errors';
import { writeRows, type LocalDb } from './store';
import { nowIso, syncOnce, type SyncResult } from './sync';
import { createSyncLoop } from './sync-loop';

/**
 * Kern van de app-opslag, zonder DOM (testbaar). HARDE REGEL: een lokale write wacht NOOIT
 * op het netwerk of op een lopende sync. saveRows schrijft lokaal en zet de sync daarna
 * alleen AAN (fire-and-forget); een hangende of falende sync raakt de write niet.
 *
 * getDb onthoudt een mislukte open NIET: anders blijft na één fout (bv. een Chrome-
 * UnknownError bij het opstarten) elke write en elke query de hele sessie stil falen.
 */
export interface LocalAppDeps {
  readonly open: () => Promise<LocalDb>;
  readonly fetch: typeof fetch;
  readonly nowMs: () => number;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
  readonly onResult?: (result: SyncResult) => void;
  /** Elke mislukte open/write/read, precies één keer per fout (UI-melding + Console). */
  readonly onLocalError?: (op: LocalOp, error: unknown) => void;
}

export function createLocalApp(deps: LocalAppDeps) {
  const reported = new WeakSet<object>();
  const report = (op: LocalOp, e: unknown) => {
    if (typeof e === 'object' && e !== null) {
      if (reported.has(e)) return;
      reported.add(e);
    }
    try {
      deps.onLocalError?.(op, e);
    } catch {
      // melden mag zelf nooit iets breken
    }
  };

  let dbPromise: Promise<LocalDb> | null = null;
  const getDb = (): Promise<LocalDb> => {
    if (!dbPromise) {
      const p = deps.open();
      dbPromise = p;
      p.catch((e: unknown) => {
        report('open', e);
        if (dbPromise === p) dbPromise = null;
      });
    }
    return dbPromise;
  };

  let loop: ReturnType<typeof createSyncLoop> | null = null;

  const trigger = () => {
    // Nooit awaiten en nooit laten gooien: de sync is los van elke lokale write.
    loop?.trigger().catch(() => {});
  };

  return {
    getDb,
    report,
    trigger,
    startLoop() {
      if (loop) return;
      loop = createSyncLoop({
        syncOnce: async () => syncOnce({ db: await getDb(), fetch: deps.fetch, nowMs: deps.nowMs }),
        setTimer: deps.setTimer,
        clearTimer: deps.clearTimer,
        ...(deps.onResult ? { onResult: deps.onResult } : {}),
      });
    },
    stopLoop() {
      loop?.stop();
      loop = null;
    },
    /** Lokaal opslaan (rij + outbox in één transactie), daarna de sync aanzetten. */
    async saveRows(entries: readonly OutboxEntry[]): Promise<void> {
      try {
        await writeRows(await getDb(), entries);
      } catch (e) {
        report('write', e); // een mislukte open is al als 'open' gemeld
        throw e;
      }
      trigger();
    },
    /** Tijdstempel voor een nieuwe write (lokale klok + klokverschil met de server). */
    async stampNow(): Promise<string> {
      try {
        return await nowIso(await getDb(), deps.nowMs());
      } catch (e) {
        report('read', e);
        throw e;
      }
    },
  };
}
