import { describe, expect, it } from 'vitest';
import { formatLoad, isBodyweightExercise, nextTargets, type LoggedSet } from '../src/index';

/**
 * Lichaamsgewicht-oefeningen (Pull-up, Dips, Hanging leg raise): 0 kg = geen extra gewicht.
 * Weergave "LG" of "+2,5 kg" in plaats van "0 kg" / "2,5 kg".
 */
const PULLUP = 'eac9230d-909b-44e4-ad1f-2b202c300553';
const DIPS = 'd76c18ee-e68a-4ca9-8a6a-b372f9c42125';
const HLR = 'fecc507e-0bb4-40d3-aca2-8e61866ffc42';
const BENCH = 'c3cc5582-d983-4756-989d-6be611f6088b';

describe('lichaamsgewicht-oefeningen', () => {
  it('Pull-up, Dips en Hanging leg raise; andere niet', () => {
    expect([PULLUP, DIPS, HLR].every(isBodyweightExercise)).toBe(true);
    expect(isBodyweightExercise(BENCH)).toBe(false);
    expect(isBodyweightExercise('eigen-oefening')).toBe(false);
  });

  it.each([
    [0, PULLUP, 'LG'],
    [2.5, PULLUP, '+2,5 kg'],
    [10, DIPS, '+10 kg'],
    [32.5, BENCH, '32,5 kg'],
    [0, BENCH, '0 kg'],
    [null, PULLUP, '—'],
    [null, BENCH, '—'],
  ])('formatLoad(%s, …) → %s', (kg, id, text) => {
    expect(formatLoad(kg, id)).toBe(text);
  });
});

describe('progressie op 0 kg (lichaamsgewicht)', () => {
  const pullup = {
    id: PULLUP,
    incrementKg: 2.5,
    setCount: 1,
    defaultRange: { min: 6, max: 10 },
    sameRangeForAllSets: true,
    setRanges: {},
    startWeightKg: null,
    primaryMuscles: ['rug'],
    secondaryMuscles: ['biceps'],
  };
  const s = (session: number, reps: number, weightKg = 0): LoggedSet => ({
    id: `s${session}`,
    sessionId: `sess${session}`,
    sessionStartedAt: new Date(Date.UTC(2026, 10, session)).toISOString(),
    exerciseId: PULLUP,
    setNumber: 1,
    isWarmup: false,
    weightKg,
    reps,
    rir: null,
    note: null,
    range: { min: 6, max: 10 },
    updatedAt: new Date(Date.UTC(2026, 10, session)).toISOString(),
    deletedAt: null,
  });

  it('boven de range op LG → volgende keer +2,5 kg', () => {
    expect(nextTargets(pullup, [s(1, 11)])[0]?.targetWeightKg).toBe(2.5);
  });

  it('binnen de range op LG → LG blijft', () => {
    expect(nextTargets(pullup, [s(1, 8)])[0]?.targetWeightKg).toBe(0);
  });

  it('missers op LG → nooit onder 0', () => {
    expect(nextTargets(pullup, [s(1, 4), s(2, 5)])[0]?.targetWeightKg).toBe(0);
  });
});
