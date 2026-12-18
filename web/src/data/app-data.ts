import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { createLocalApp } from './local-app';
import { createErrorLog, type LocalError } from './local-errors';
import { openLocalDb, type LocalDb } from './store';
import type { SyncResult } from './sync';

/**
 * Eén lokale database en één sync-lus voor de hele app. Schermen lezen via useLive (werkt
 * vanzelf bij na een lokale write of een pull) en schrijven via saveRows (lokaal opslaan,
 * daarna sync aanzetten). Werkt volledig offline; de sync haalt in zodra er verbinding is.
 */
const listeners = new Set<(r: SyncResult) => void>();
let lastResult: SyncResult | null = null;

const safeStorage = (() => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
})();
/** Mislukte open/write/read: Console + blijvende melding (overleeft herladen). */
export const localErrors = createErrorLog(typeof window === 'undefined' ? null : safeStorage);

const core = createLocalApp({
  open: () => openLocalDb(),
  fetch: (...a) => fetch(...a),
  nowMs: Date.now,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  onLocalError: (op, e) => void localErrors.add(op, e),
  onResult: (r) => {
    lastResult = r;
    for (const l of listeners) l(r);
  },
});

/** Eén lokale database; een mislukte open wordt bij de volgende aanroep opnieuw geprobeerd. */
export const getDb = core.getDb;
/** Lokaal opslaan en daarna de sync aanzetten; wacht NOOIT op het netwerk of de sync. */
export const saveRows = core.saveRows;
/** Tijdstempel voor een nieuwe write (lokale klok + klokverschil met de server). */
export const stampNow = core.stampNow;

let started = false;
export function startSync(): () => void {
  if (started) return () => {};
  started = true;
  core.startLoop();
  const onVisible = () => document.visibilityState === 'visible' && core.trigger();
  window.addEventListener('online', core.trigger);
  document.addEventListener('visibilitychange', onVisible);
  core.trigger();
  return () => {
    window.removeEventListener('online', core.trigger);
    document.removeEventListener('visibilitychange', onVisible);
    core.stopLoop();
    started = false;
  };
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
    getDb().then(
      (db) => {
        if (cancelled) return;
        sub = liveQuery(() => query(db)).subscribe({
          next: setValue,
          error: (e: unknown) => core.report('read', e),
        });
      },
      () => {},
    ); // mislukte open: al gemeld door getDb
    return () => {
      cancelled = true;
      sub?.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps komen van de aanroeper
  }, deps);
  return value;
}

export function useLocalErrors(): readonly LocalError[] {
  const [list, setList] = useState(localErrors.list());
  useEffect(() => localErrors.subscribe(setList), []);
  return list;
}
