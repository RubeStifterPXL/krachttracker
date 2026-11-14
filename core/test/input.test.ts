import { describe, expect, it } from 'vitest';
import {
  canAddExerciseToSession,
  findSlotConflicts,
  formatDecimal,
  formatFixed,
  formatKg,
  formatTargetLine,
  nextTargets,
  parseDecimal,
  validateExerciseConfig,
  validateSessionDraft,
  type LoggedSet,
} from '../src/index';
import { exercise, session } from './helpers';

describe('decimale invoer: komma én punt', () => {
  it.each([
    ['32,5', 32.5],
    ['32.5', 32.5],
    [' 32,50 ', 32.5],
    ['32', 32],
    [',5', 0.5],
    ['.5', 0.5],
    ['5,', 5],
    ['0,1', 0.1],
    ['-2,5', -2.5],
    ['1 250', 1250],
  ])('%j → %d', (input, expected) => {
    expect(parseDecimal(input)).toBe(expected);
  });

  it.each(['', '   ', 'abc', '1,2,3', '1.234,5', '1,234.5', '12kg', ',', '.', '1e3', '--1'])(
    '%j → null',
    (input) => {
      expect(parseDecimal(input)).toBeNull();
    },
  );

  it('toont getallen met een komma', () => {
    expect(formatDecimal(32.5)).toBe('32,5');
    expect(formatDecimal(32)).toBe('32');
    expect(formatDecimal(31.25)).toBe('31,25');
    expect(formatDecimal(100)).toBe('100');
    expect(formatDecimal(86.8, 1)).toBe('86,8');
    expect(formatFixed(170, 1)).toBe('170,0');
    expect(formatKg(31.25)).toBe('31,25 kg');
  });

  it('wat getoond wordt, kan weer ingelezen worden', () => {
    for (const n of [0, 0.5, 1.25, 32.5, 100, 297.5]) {
      expect(parseDecimal(formatDecimal(n))).toBe(n);
    }
  });
});

describe('logscherm-regel', () => {
  it('toont alleen doelgewicht en range', () => {
    const [s1, s2] = nextTargets(
      exercise(),
      session(0, [
        [30, 11],
        [31.25, 8],
      ]),
    );
    if (!s1 || !s2) throw new Error('geen doelen');
    expect(formatTargetLine(s1)).toBe('S1 32 kg · 6–10');
    expect(formatTargetLine(s2)).toBe('S2 31,25 kg · 6–10');
  });

  it('zonder doelgewicht een streepje', () => {
    const [s1] = nextTargets(exercise({ defaultRange: { min: 8, max: 8 } }), []);
    if (!s1) throw new Error('geen doel');
    expect(formatTargetLine(s1)).toBe('S1 — · 8');
  });
});

describe('validatie', () => {
  const set = (setNumber: number) => ({ setNumber, weightKg: 30, reps: 8, rir: null });

  it('aanvaardt een geldige sessie', () => {
    const r = validateSessionDraft({
      exercises: [
        { exerciseId: 'bench', sets: [set(1), set(2)] },
        { exerciseId: 'squat', sets: [set(1)] },
      ],
    });
    expect(r.ok).toBe(true);
  });

  it('weigert dezelfde oefening twee keer in één sessie', () => {
    const r = validateSessionDraft({
      exercises: [
        { exerciseId: 'bench', sets: [set(1)] },
        { exerciseId: 'squat', sets: [set(1)] },
        { exerciseId: 'bench', sets: [set(2)] },
      ],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.issues).toEqual([
        expect.objectContaining({ path: 'exercises[2]', code: 'exercise_twice_in_session' }),
      ]);
    }
    expect(canAddExerciseToSession(['bench', 'squat'], 'bench')).toBe(false);
    expect(canAddExerciseToSession(['bench', 'squat'], 'row')).toBe(true);
  });

  it('weigert hetzelfde setnummer twee keer en ongeldige waarden', () => {
    const r = validateSessionDraft({
      exercises: [
        {
          exerciseId: 'bench',
          sets: [
            set(1),
            set(1),
            { setNumber: 2, weightKg: -5, reps: 7.5, rir: 11 },
            { setNumber: 3, weightKg: 30, reps: 8 }, // RIR weggelaten mag
          ],
        },
      ],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.issues.map((i) => i.code).sort()).toEqual([
        'reps_invalid',
        'rir_invalid',
        'set_number_twice',
        'weight_invalid',
      ]);
    }
  });

  it('vindt sets die hetzelfde slot claimen (zelfde sessie, oefening en setnummer)', () => {
    const [a] = session(0, [[30, 8]]);
    if (!a) throw new Error('geen set');
    const b: LoggedSet = { ...a, id: 'andere-id', reps: 9 };
    expect(findSlotConflicts([a, a, ...session(7, [[30, 8]])])).toEqual([]);
    expect(findSlotConflicts([b, a]).map((g) => g.map((s) => s.id))).toEqual([['andere-id', a.id]]);
  });

  it('valideert de instellingen van een oefening', () => {
    expect(validateExerciseConfig(exercise()).ok).toBe(true);
    const r = validateExerciseConfig(
      exercise({
        incrementKg: 0,
        setCount: 0,
        defaultRange: { min: 10, max: 6 },
        setRanges: { 2: { min: 0, max: 8 } },
        primaryMuscles: [],
      }),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.issues.map((i) => i.code).sort()).toEqual([
        'increment_invalid',
        'primary_muscle_required',
        'range_inverted',
        'range_min_invalid',
        'set_count_invalid',
      ]);
    }
  });
});
