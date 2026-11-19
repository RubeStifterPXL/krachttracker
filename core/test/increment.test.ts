import { describe, expect, it } from 'vitest';
import { validateExerciseConfig } from '../src/index';

/** Stapgrootte per oefening (incrementKg): > 0, max. 2 decimalen (bv. 1 / 1,25 / 2 / 2,5 / 5). */
const config = (incrementKg: number) => ({
  id: 'x',
  primaryMuscles: ['borst'],
  secondaryMuscles: [],
  incrementKg,
  setCount: 2,
  defaultRange: { min: 6, max: 10 },
  sameRangeForAllSets: true,
  setRanges: {},
  startWeightKg: null,
});

describe('stapgrootte (incrementKg)', () => {
  it.each([1, 1.25, 2, 2.5, 5, 0.5, 0.25, 10])('%s kg is geldig', (kg) => {
    expect(validateExerciseConfig(config(kg)).ok).toBe(true);
  });

  it.each([0, -2.5, 1.255, 0.001, Number.NaN, Number.POSITIVE_INFINITY])(
    '%s kg is ongeldig',
    (kg) => {
      const r = validateExerciseConfig(config(kg));
      expect(r.ok).toBe(false);
      expect(!r.ok && r.issues.map((i) => i.code)).toContain('increment_invalid');
    },
  );
});
