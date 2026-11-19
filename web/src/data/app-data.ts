import type { OutboxEntry } from '@fit/core';
import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { openLocalDb, writeRows, type LocalDb } from './store';
import { nowIso, syncOnce, type SyncResult } from './sync';
import { createSyncLoop } from './sync-loop';

/**
 * Eén lokale database en één sync-lus voor de hele app. Schermen lezen via useLive (werkt
 * vanzelf bij na een lokale write of een pull) en schrijven via saveRows (lokaal opslaan,
 * daarna sync aanzetten). Werkt volledig offline; de sync haalt in zodra er verbinding is.
 */
let dbPromise: Promise<LocalDb> | null = null;
export const getDb = () => (dbPromise ??= openLocalDb());

let loop: ReturnType<typeof createSyncLoop> | null = null;
const listeners = new Set<(r: SyncResult) => void>();
let lastResult: SyncResult | null = null;

export function startSync(): () => void {
  if (loop) return () => {};
  loop = createSyncLoop({
    syncOnce: async () =>
      syncOnce({ db: await getDb(), fetch: (...a) => fetch(...a), nowMs: Date.now }),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    onResult: (r) => {
      lastResult = r;
      for (const l of listeners) l(r);
    },
  });
  const kick = () => void loop?.trigger();
  const onVisible = () => document.visibilityState === 'visible' && kick();
  window.addEventListener('online', kick);
  document.addEventListener('visibilitychange', onVisible);
  kick();
  return () => {
    window.removeEventListener('online', kick);
    document.removeEventListener('visibilitychange', onVisible);
    loop?.stop();
    loop = null;
  };
}

/** Lokaal opslaan (rij + outbox in één transactie) en meteen een sync proberen. */
export async function saveRows(entries: readonly OutboxEntry[]): Promise<void> {
  await writeRows(await getDb(), entries);
  void loop?.trigger();
}

/** Tijdstempel voor een nieuwe write (lokale klok + klokverschil met de server). */
export async function stampNow(): Promise<string> {
  return nowIso(await getDb(), Date.now());
}

export function useSyncResult(): SyncResult | null {
  const [result, setResult] = useState(lastResult);
  useEffect(() => {
    listeners.add(setResult);
    return () => void listeners.delete(setResult);
  }, []);
  return result;
}

/** Live query op de lokale database; undefined tot het eerste resultaat er is. */
export function useLive<T>(
  query: (db: LocalDb) => Promise<T>,
  deps: readonly unknown[],
): T | undefined {
  const [value, setValue] = useState<T>();
  useEffect(() => {
    let sub: { unsubscribe(): void } | undefined;
    let cancelled = false;
    void getDb().then((db) => {
      if (cancelled) return;
      sub = liveQuery(() => query(db)).subscribe({ next: setValue, error: () => {} });
    });
    return () => {
      cancelled = true;
      sub?.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps komen van de aanroeper
  }, deps);
  return value;
}
