import type { OutboxEntry } from '@fit/core';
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
}

export function createLocalApp(deps: LocalAppDeps) {
  let dbPromise: Promise<LocalDb> | null = null;
  const getDb = (): Promise<LocalDb> => {
    if (!dbPromise) {
      const p = deps.open();
      dbPromise = p;
      p.catch(() => {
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
      await writeRows(await getDb(), entries);
      trigger();
    },
    /** Tijdstempel voor een nieuwe write (lokale klok + klokverschil met de server). */
    async stampNow(): Promise<string> {
      return nowIso(await getDb(), deps.nowMs());
    },
  };
}
