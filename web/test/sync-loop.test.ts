import { describe, expect, it } from 'vitest';
import type { SyncResult } from '../src/data/sync';
import { createSyncLoop } from '../src/data/sync-loop';

const ok = (needsMore = false): SyncResult => ({
  ok: true,
  pushed: 0,
  pulled: 0,
  failures: 0,
  fullResync: false,
  needsMore,
});
const offline: SyncResult = { ok: false, reason: 'offline' };

/** Nagebootste timer: onthoudt geplande callbacks zonder echt te wachten. */
function fakeTimers() {
  const scheduled: { ms: number; fn: () => void }[] = [];
  return {
    scheduled,
    setTimer: (fn: () => void, ms: number) => {
      scheduled.push({ ms, fn });
      return scheduled.length;
    },
    clearTimer: () => {},
  };
}

describe('sync-lus', () => {
  it('needsMore → meteen nog een ronde, tot alles weg is', async () => {
    const results = [ok(true), ok(true), ok(false)];
    let calls = 0;
    const loop = createSyncLoop({
      syncOnce: async () => results[calls++] ?? ok(),
      ...fakeTimers(),
    });
    await loop.trigger();
    expect(calls).toBe(3);
  });

  it('offline → nieuwe poging met backoff (5 s, 10 s, …); succes zet de teller terug', async () => {
    const timers = fakeTimers();
    const results = [offline, offline, ok(), offline];
    let i = 0;
    const loop = createSyncLoop({ syncOnce: async () => results[i++] ?? ok(), ...timers });
    await loop.trigger();
    await loop.trigger();
    await loop.trigger();
    await loop.trigger();
    expect(timers.scheduled.map((s) => s.ms)).toEqual([5_000, 10_000, 5_000]);
  });

  it('niet ingelogd (401) → geen herhaling (eerst opnieuw inloggen)', async () => {
    const timers = fakeTimers();
    const loop = createSyncLoop({
      syncOnce: async () => ({ ok: false, reason: 'unauthorized', status: 401 }),
      ...timers,
    });
    await loop.trigger();
    expect(timers.scheduled).toEqual([]);
  });

  it('een trigger tijdens een lopende ronde wordt niet dubbel uitgevoerd, wel nagedaan', async () => {
    let calls = 0;
    let release: () => void = () => {};
    const loop = createSyncLoop({
      syncOnce: () =>
        new Promise<SyncResult>((resolve) => {
          calls++;
          if (calls === 1) release = () => resolve(ok());
          else resolve(ok());
        }),
      ...fakeTimers(),
    });
    const first = loop.trigger();
    const second = loop.trigger(); // tijdens ronde 1
    release();
    await Promise.all([first, second]);
    expect(calls).toBe(2);
  });

  it('meldt de toestand na elke ronde', async () => {
    const states: SyncResult[] = [];
    const loop = createSyncLoop({
      syncOnce: async () => ok(),
      ...fakeTimers(),
      onResult: (r) => states.push(r),
    });
    await loop.trigger();
    expect(states).toEqual([ok()]);
  });
});
