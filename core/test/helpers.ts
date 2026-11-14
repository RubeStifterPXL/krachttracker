import type { ExerciseConfig, LoggedSet, RepRange } from '../src/index';

export const R_6_10: RepRange = { min: 6, max: 10 };

export function exercise(over: Partial<ExerciseConfig> = {}): ExerciseConfig {
  return {
    id: 'bench',
    incrementKg: 2,
    setCount: 2,
    defaultRange: R_6_10,
    sameRangeForAllSets: true,
    primaryMuscles: ['borst'],
    secondaryMuscles: ['triceps', 'schouders'],
    ...over,
  };
}

export interface SessionOptions {
  exerciseId?: string;
  /** Range-snapshot voor alle sets, of per setnummer. */
  range?: RepRange | Record<number, RepRange>;
  /** Voorvoegsel voor de sessie-id, bv. het sjabloon waarin de sessie viel. */
  sessionPrefix?: string;
  /** Uur (UTC) waarop de sessie startte. */
  hourUtc?: number;
  /** Opwarmsets (eigen nummering W1, W2, …) in plaats van werksets. */
  warmup?: boolean;
}

function isRange(r: RepRange | Record<number, RepRange>): r is RepRange {
  return 'min' in r && 'max' in r;
}

/**
 * Eén sessie van één oefening. `day` = aantal dagen na 2026-01-05 (een maandag).
 * `sets` = [gewicht, reps] per setnummer, in volgorde S1, S2, …
 */
export function session(
  day: number,
  sets: readonly (readonly [number, number])[],
  opts: SessionOptions = {},
): LoggedSet[] {
  const exerciseId = opts.exerciseId ?? 'bench';
  const startedAt = new Date(Date.UTC(2026, 0, 5 + day, opts.hourUtc ?? 17)).toISOString();
  const sessionId = `${opts.sessionPrefix ?? 'sess'}-${String(day).padStart(4, '0')}`;
  const range = opts.range ?? R_6_10;

  const isWarmup = opts.warmup ?? false;

  return sets.map(([weightKg, reps], i) => {
    const setNumber = i + 1;
    return {
      id: `${sessionId}-${exerciseId}-${isWarmup ? 'w' : 's'}${setNumber}`,
      sessionId,
      sessionStartedAt: startedAt,
      exerciseId,
      setNumber,
      isWarmup,
      weightKg,
      reps,
      rir: null,
      note: null,
      range: isRange(range) ? range : (range[setNumber] ?? R_6_10),
      updatedAt: startedAt,
      deletedAt: null,
    };
  });
}

/** Deterministische PRNG (mulberry32), zodat shuffle-tests reproduceerbaar zijn. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled<T>(items: readonly T[], seed: number): T[] {
  const rand = prng(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}
