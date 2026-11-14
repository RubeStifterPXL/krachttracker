import { describe, expect, it } from 'vitest';
import {
  canonicalHistory,
  findSlotConflicts,
  nextTargets,
  prsByReps,
  validateSessionDraft,
  weeklyVolume,
  type LoggedSet,
  type MuscleMap,
} from '../src/index';
import { exercise, session, shuffled } from './helpers';

/** Sessie met opwarmsets én werksets van dezelfde oefening (zelfde sessie-id). */
function withWarmups(
  day: number,
  warmups: readonly (readonly [number, number])[],
  working: readonly (readonly [number, number])[],
): LoggedSet[] {
  return [...session(day, warmups, { warmup: true }), ...session(day, working)];
}

describe('opwarmsets tellen niet mee voor progressie', () => {
  const single = exercise({ setCount: 1 });

  it('een lichte opwarmset met veel reps verhoogt het doel niet', () => {
    // W1 20×15 zou "boven de range" zijn; S1 30×8 is binnen de range.
    const h = withWarmups(0, [[20, 15]], [[30, 8]]);
    expect(nextTargets(single, h).map((t) => t.targetWeightKg)).toEqual([30]);
  });

  it('opwarmset W1 en werkset S1 botsen niet (eigen nummering)', () => {
    const h = withWarmups(0, [[20, 5]], [[30, 11]]);
    expect(canonicalHistory(h)).toHaveLength(2);
    expect(findSlotConflicts(h)).toEqual([]);
    expect(nextTargets(single, h).map((t) => t.targetWeightKg)).toEqual([32]);
  });

  it('opwarmsets met weinig reps tellen niet als misser', () => {
    // Twee sessies met een "misser" als opwarmset; de werksets zijn telkens binnen de range.
    const h = [...withWarmups(0, [[25, 3]], [[32, 7]]), ...withWarmups(7, [[25, 3]], [[32, 7]])];
    const [t] = nextTargets(single, h);
    expect(t?.targetWeightKg).toBe(32);
    expect(t?.recentMisses).toBe(0);
  });

  it('opwarmsets op een ander gewicht resetten de misser-teller niet', () => {
    const h = [
      ...withWarmups(0, [[20, 10]], [[32, 5]]), // misser op 32
      ...withWarmups(7, [[24, 10]], [[32, 5]]), // tweede misser op 32
    ];
    expect(nextTargets(single, h).map((t) => t.targetWeightKg)).toEqual([30]);
  });

  it('een sessie met alleen opwarmsets telt niet als sessie', () => {
    const h = [
      ...session(0, [[32, 5]]), // misser
      ...session(
        3,
        [
          [20, 10],
          [25, 5],
        ],
        { warmup: true },
      ), // alleen opwarmen, dan gestopt
      ...session(7, [[32, 7]]),
      ...session(14, [[32, 5]]), // tweede misser in 3 sessies → verlagen
    ];
    expect(nextTargets(single, h).map((t) => t.targetWeightKg)).toEqual([30]);
  });

  it('zonder werksets: geen doel uit de opwarmsets', () => {
    const h = session(0, [[20, 10]], { warmup: true });
    const [t] = nextTargets(single, h);
    expect(t?.targetWeightKg).toBeNull();
    expect(t?.reason).toBe('no-history');
  });

  it('volgorde en dubbels maken nog steeds niet uit', () => {
    const config = exercise();
    const h = [
      ...withWarmups(
        0,
        [
          [20, 10],
          [25, 5],
        ],
        [
          [30, 11],
          [30, 8],
        ],
      ),
      ...withWarmups(
        7,
        [[20, 10]],
        [
          [32, 5],
          [30, 11],
        ],
      ),
      ...withWarmups(
        14,
        [
          [20, 10],
          [26, 3],
        ],
        [
          [32, 5],
          [32, 7],
        ],
      ),
    ];
    const expected = nextTargets(config, h);
    expect(expected.map((t) => t.targetWeightKg)).toEqual([30, 32]);
    for (let seed = 1; seed <= 20; seed++) {
      expect(nextTargets(config, shuffled([...h, ...h], seed))).toEqual(expected);
    }
  });

  it('werkset achteraf als opwarmset aangeduid: de nieuwste versie wint', () => {
    const [s1] = session(0, [[30, 11]]);
    if (!s1) throw new Error('geen set');
    const relabeled: LoggedSet = { ...s1, isWarmup: true, updatedAt: '2026-01-06T09:00:00.000Z' };
    expect(nextTargets(single, [s1, relabeled]).map((t) => t.targetWeightKg)).toEqual([null]);
    expect(nextTargets(single, [relabeled, s1]).map((t) => t.targetWeightKg)).toEqual([null]);
  });
});

describe("opwarmsets tellen niet mee voor PR's", () => {
  it('een zware opwarmset is geen PR', () => {
    // Uitzonderlijk: opwarmset (single) zwaarder dan alles wat ooit als werkset met 1 rep gedaan is.
    const h = [
      ...session(0, [[100, 1]]),
      ...withWarmups(
        7,
        [
          [120, 1],
          [60, 5],
        ],
        [[90, 5]],
      ),
    ];
    expect(prsByReps('bench', h)).toEqual([
      { reps: 1, weightKg: 100, setId: 'sess-0000-bench-s1', date: '2026-01-05' },
      { reps: 5, weightKg: 90, setId: 'sess-0007-bench-s1', date: '2026-01-12' },
    ]);
  });

  it('alleen opwarmsets → geen PRs', () => {
    expect(prsByReps('bench', session(0, [[60, 5]], { warmup: true }))).toEqual([]);
  });
});

describe('opwarmsets tellen niet mee voor weekvolume', () => {
  const muscles: MuscleMap = {
    bench: { primaryMuscles: ['borst'], secondaryMuscles: ['triceps'] },
  };

  it('alleen werksets tellen als harde sets', () => {
    const h = withWarmups(
      0,
      [
        [20, 10],
        [40, 5],
        [60, 3],
      ],
      [
        [80, 8],
        [80, 7],
      ],
    );
    expect(weeklyVolume(h, muscles, '2026-W02')).toEqual({ borst: 2, triceps: 1 });
  });

  it('week met alleen opwarmsets → leeg', () => {
    const h = session(0, [[20, 10]], { warmup: true });
    expect(weeklyVolume(h, muscles, '2026-W02')).toEqual({});
  });
});

describe('opwarmsets in de historie en validatie', () => {
  it('blijven bewaard in de canonieke historie, vóór de werksets', () => {
    const h = withWarmups(
      0,
      [
        [20, 10],
        [25, 5],
      ],
      [[30, 8]],
    );
    expect(canonicalHistory(shuffled(h, 5)).map((s) => s.id)).toEqual([
      'sess-0000-bench-w1',
      'sess-0000-bench-w2',
      'sess-0000-bench-s1',
    ]);
  });

  it('W1 naast S1 mag; twee keer W1 niet', () => {
    const base = { weightKg: 20, reps: 10, rir: null };
    expect(
      validateSessionDraft({
        exercises: [
          {
            exerciseId: 'bench',
            sets: [
              { ...base, setNumber: 1, isWarmup: true },
              { ...base, setNumber: 2, isWarmup: true },
              { ...base, setNumber: 1 },
            ],
          },
        ],
      }).ok,
    ).toBe(true);

    const r = validateSessionDraft({
      exercises: [
        {
          exerciseId: 'bench',
          sets: [
            { ...base, setNumber: 1, isWarmup: true },
            { ...base, setNumber: 1, isWarmup: true },
          ],
        },
      ],
    });
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(r.issues[0]).toMatchObject({ code: 'set_number_twice', path: 'exercises[0].sets[1]' });
  });
});
