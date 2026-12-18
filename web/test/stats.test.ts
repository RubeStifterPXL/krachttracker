import type { ExerciseRow, SessionRow, SetRow } from '@fit/core';
import { describe, expect, it } from 'vitest';
import { exerciseHistory, exercisesByRecency, shiftWeek, weekVolume } from '../src/stats/stats';

const T = '2026-11-01T00:00:00.000Z';
const ex = (
  id: string,
  name: string,
  primary: string[],
  secondary: string[] = [],
): ExerciseRow => ({
  id,
  name,
  incrementKg: 2.5,
  setCount: 2,
  defaultRange: { min: 6, max: 10 },
  sameRangeForAllSets: true,
  setRanges: {},
  startWeightKg: null,
  primaryMuscles: primary,
  secondaryMuscles: secondary,
  updatedAt: T,
  deletedAt: null,
});
const BENCH = ex('bench', 'Bench press (barbell)', ['borst'], ['triceps', 'schouders']);
const ROW = ex('row', 'Row (cable)', ['rug'], ['biceps']);
const SQUAT = ex('squat', 'Squat (barbell)', ['quadriceps']);

const session = (id: string, startedAt: string): SessionRow => ({
  id,
  startedAt,
  templateDayId: null,
  note: null,
  updatedAt: startedAt,
  deletedAt: null,
});
const set = (o: Partial<SetRow> & Pick<SetRow, 'id' | 'sessionId'>): SetRow => ({
  exerciseId: 'bench',
  setNumber: 1,
  isWarmup: false,
  weightKg: 30,
  reps: 8,
  rir: null,
  note: null,
  range: { min: 6, max: 10 },
  updatedAt: T,
  deletedAt: null,
  ...o,
});

// Ma 23 nov (W48) en ma 30 nov (W49), 18:00 Brussel.
const S1 = session('s1', '2026-11-23T17:00:00.000Z');
const S2 = session('s2', '2026-11-30T17:00:00.000Z');
const SETS = [
  set({ id: 'w', sessionId: 's1', isWarmup: true, weightKg: 20, reps: 10 }),
  set({ id: 'a1', sessionId: 's1', weightKg: 30, reps: 11 }),
  set({ id: 'a2', sessionId: 's1', setNumber: 2, weightKg: 30, reps: 8 }),
  set({ id: 'r1', sessionId: 's1', exerciseId: 'row', weightKg: 50, reps: 10 }),
  set({ id: 'b1', sessionId: 's2', weightKg: 32.5, reps: 8, note: 'zwaar' }),
  set({ id: 'b2', sessionId: 's2', setNumber: 2, weightKg: 30, reps: 10 }),
  set({ id: 'weg', sessionId: 's2', setNumber: 3, weightKg: 99, reps: 1, deletedAt: T }),
];

describe('historie per oefening (4c)', () => {
  it('nieuwste sessie eerst, W vóór S, met reps en notities; verwijderde set telt niet', () => {
    const h = exerciseHistory('bench', [S1, S2], SETS);
    expect(h.sessions.map((s) => s.date)).toEqual(['2026-11-30', '2026-11-23']);
    expect(h.sessions[1]?.sets.map((s) => `${s.label} ${s.weightKg}×${s.reps}`)).toEqual([
      'W1 20×10',
      'S1 30×11',
      'S2 30×8',
    ]);
    expect(h.sessions[0]?.sets[0]?.note).toBe('zwaar');
    expect(h.sessions[0]?.sets.map((s) => s.id)).not.toContain('weg');
  });

  it("PR's per exact aantal reps; de set die het PR zette is gemarkeerd, opwarmset nooit", () => {
    const h = exerciseHistory('bench', [S1, S2], SETS);
    expect(h.prs.map((p) => [p.reps, p.weightKg])).toEqual([
      [8, 32.5],
      [10, 30],
      [11, 30],
    ]);
    const marked = h.sessions.flatMap((s) => s.sets.filter((x) => x.pr).map((x) => x.id));
    expect(marked.sort()).toEqual(['a1', 'b1', 'b2']);
  });

  it('sets van een verwijderde sessie tellen niet', () => {
    const h = exerciseHistory('bench', [S1, { ...S2, deletedAt: T }], SETS);
    expect(h.sessions).toHaveLength(1);
  });

  it('oefeningen: laatst getraind bovenaan, nooit getraind daarna op naam', () => {
    const order = exercisesByRecency([SQUAT, ROW, BENCH], [S1, S2], SETS).map((x) => [
      x.exercise.id,
      x.lastDate,
    ]);
    expect(order).toEqual([
      ['bench', '2026-11-30'],
      ['row', '2026-11-23'],
      ['squat', null],
    ]);
  });
});

describe('weekvolume (4c)', () => {
  it('primair 1, secundair 0,5, opwarmset telt niet; grootste eerst', () => {
    expect(weekVolume('2026-W48', [BENCH, ROW], [S1, S2], SETS)).toEqual([
      { muscle: 'borst', sets: 2 },
      { muscle: 'rug', sets: 1 },
      { muscle: 'schouders', sets: 1 },
      { muscle: 'triceps', sets: 1 },
      { muscle: 'biceps', sets: 0.5 },
    ]);
    expect(weekVolume('2026-W50', [BENCH, ROW], [S1, S2], SETS)).toEqual([]);
  });

  it('weken verschuiven, ook over de jaargrens', () => {
    expect(shiftWeek('2026-W48', 1)).toBe('2026-W49');
    expect(shiftWeek('2026-W01', -1)).toBe('2025-W52');
    expect(shiftWeek('2026-W53', 1)).toBe('2027-W01');
  });
});
