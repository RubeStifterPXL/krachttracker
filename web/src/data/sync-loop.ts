import { nextRetryDelayMs, type SyncResult } from './sync';

/**
 * Laat de sync-motor draaien: `trigger()` na elke lokale bewerking, bij het openen van de
 * app, bij `online` en wanneer het tabblad weer zichtbaar wordt. Nooit twee rondes tegelijk;
 * een trigger tijdens een ronde wordt daarna nog één keer uitgevoerd. Na een mislukte ronde
 * (offline/serverfout) volgt een nieuwe poging met backoff; bij 401 niet (eerst inloggen).
 */
export interface SyncLoopDeps {
  readonly syncOnce: () => Promise<SyncResult>;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
  readonly onResult?: (result: SyncResult) => void;
}

export function createSyncLoop(deps: SyncLoopDeps) {
  let running: Promise<void> | null = null;
  let pending = false;
  let attempt = 0;
  let timer: unknown = null;

  const schedule = (ms: number) => {
    if (timer !== null) deps.clearTimer(timer);
    timer = deps.setTimer(() => {
      timer = null;
      void trigger();
    }, ms);
  };

  async function runRounds(): Promise<void> {
    for (;;) {
      pending = false;
      const result = await deps.syncOnce();
      deps.onResult?.(result);
      if (!result.ok) {
        if (result.reason !== 'unauthorized') schedule(nextRetryDelayMs(attempt++));
        return;
      }
      attempt = 0;
      if (!result.needsMore && !pending) return;
    }
  }

  async function trigger(): Promise<void> {
    if (running) {
      pending = true;
      return running;
    }
    running = runRounds().finally(() => {
      running = null;
    });
    return running;
  }

  return {
    trigger,
    stop() {
      if (timer !== null) deps.clearTimer(timer);
      timer = null;
    },
  };
}
