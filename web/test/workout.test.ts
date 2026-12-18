import { describe, expect, it } from 'vitest';
import type { ExerciseRow, SessionRow, SetRow } from '@fit/core';
import {
  buildSet,
  finishPlan,
  nextWarmupNumber,
  slotsFor,
  startSession,
  stepWeight,
  targetsForSession,
  toLoggedSets,
} from '../src/log/workout';

/**
 * Logscherm (fase 4a), pure logica: historie zoals de server ze ziet, doelen zonder de
 * lopende sessie, slots per oefening (W1.. boven S1..), een set bouwen bij "Set klaar".
 */
const NOW = '2026-11-19T10:00:00.000Z';
const bench: ExerciseRow = {
  id: 'bench',
  name: 'Bench press (barbell)',
  incrementKg: 2.5,
  setCount: 2,
  defaultRange: { min: 6, max: 10 },
  sameRangeForAllSets: true,
  setRanges: {},
  startWeightKg: null,
  primaryMuscles: ['borst'],
  secondaryMuscles: [],
  updatedAt: NOW,
  deletedAt: null,
};
const session = (id: string, startedAt: string, deletedAt: string | null = null): SessionRow => ({
  id,
  startedAt,
  templateDayId: 'd1',
  note: null,
  updatedAt: startedAt,
  deletedAt,
});
const set = (over: Partial<SetRow>): SetRow => ({
  id: 's',
  sessionId: 'old',
  exerciseId: 'bench',
  setNumber: 1,
  isWarmup: false,
  weightKg: 30,
  reps: 11,
  rir: null,
  note: null,
  range: { min: 6, max: 10 },
  updatedAt: NOW,
  deletedAt: null,
  ...over,
});
let n = 0;
const newId = () => `id-${++n}`;

describe('historie zoals de server ze ziet', () => {
  it('koppelt sessionStartedAt; verwijderde sets/sessies en sets zonder sessie vallen weg', () => {
    const sessions = [session('old', '2026-11-12T17:00:00.000Z'), session('weg', NOW, NOW)];
    const logged = toLoggedSets(sessions, [
      set({ id: 'a' }),
      set({ id: 'b', deletedAt: NOW }),
      set({ id: 'c', sessionId: 'weg' }),
      set({ id: 'd', sessionId: 'onbekend' }),
    ]);
    expect(logged.map((s) => [s.id, s.sessionStartedAt])).toEqual([
      ['a', '2026-11-12T17:00:00.000Z'],
    ]);
  });
});

describe('doelen voor de lopende sessie', () => {
  it('rekenen met vorige sessies, NIET met sets die je vandaag al logde', () => {
    const sessions = [session('old', '2026-11-12T17:00:00.000Z'), session('now', NOW)];
    const sets = [
      set({ id: 'a', setNumber: 1, weightKg: 30, reps: 11 }),
      set({ id: 'b', setNumber: 2, weightKg: 30, reps: 8 }),
      set({ id: 'c', sessionId: 'now', setNumber: 1, weightKg: 32.5, reps: 12 }),
    ];
    const t = targetsForSession(bench, sessions, sets, 'now');
    expect(t.map((x) => x.targetWeightKg)).toEqual([32.5, 30]);
  });

  it('zonder historie (en zonder startgewicht): geen doelgewicht', () => {
    expect(targetsForSession(bench, [], [], 'now').map((x) => x.targetWeightKg)).toEqual([
      null,
      null,
    ]);
  });
});

describe('slots per oefening', () => {
  const targets = targetsForSession(
    bench,
    [session('old', '2026-11-12T17:00:00.000Z')],
    [
      set({ id: 'a', weightKg: 30, reps: 11 }),
      set({ id: 'b', setNumber: 2, weightKg: 30, reps: 8 }),
    ],
    'now',
  );

  it('werksets S1..Sn met doelgewicht als standaard, reps leeg; opwarmsets erboven', () => {
    const slots = slotsFor(bench, [], targets, 2);
    expect(slots.map((s) => [s.label, s.defaultWeightKg, s.logged ?? null])).toEqual([
      ['W1', null, null],
      ['W2', null, null],
      ['S1', 32.5, null],
      ['S2', 30, null],
    ]);
    expect(slots.find((s) => s.label === 'S1')?.range).toEqual({ min: 6, max: 10 });
  });

  it('gelogde sets vullen hun slot; een gelogde opwarmset telt mee in het aantal W-slots', () => {
    const inSession = [
      set({ id: 'w', sessionId: 'now', isWarmup: true, setNumber: 1, weightKg: 20, reps: 10 }),
      set({ id: 's1', sessionId: 'now', setNumber: 1, weightKg: 32.5, reps: 9 }),
    ];
    const slots = slotsFor(bench, inSession, targets, 0);
    expect(slots.map((s) => [s.label, s.logged?.id ?? null])).toEqual([
      ['W1', 'w'],
      ['S1', 's1'],
      ['S2', null],
    ]);
    expect(nextWarmupNumber(slots)).toBe(2);
  });
});

describe('set bouwen bij "Set klaar"', () => {
  const base = {
    session: session('now', NOW),
    exercise: bench,
    setNumber: 1,
    isWarmup: false,
    range: { min: 6, max: 10 },
    now: NOW,
    newId,
  };

  it('geldige werkset → set-rij met range-snapshot en updatedAt', () => {
    const r = buildSet({ ...base, weightKg: 32.5, reps: 9, rir: 1, note: '  goed ' });
    expect(r.ok && r.entry).toMatchObject({
      entity: 'sets',
      row: {
        sessionId: 'now',
        exerciseId: 'bench',
        setNumber: 1,
        isWarmup: false,
        weightKg: 32.5,
        reps: 9,
        rir: 1,
        note: 'goed',
        range: { min: 6, max: 10 },
        updatedAt: NOW,
        deletedAt: null,
      },
    });
  });

  it('opnieuw opslaan van dezelfde set houdt dezelfde id (upsert, geen dubbel)', () => {
    const r = buildSet({ ...base, weightKg: 32.5, reps: 10, rir: null, note: '', existingId: 'x' });
    expect(r.ok && r.entry.row.id).toBe('x');
    expect(r.ok && r.entry.row.note).toBeNull();
  });

  it('opwarmset: RIR wordt nooit opgeslagen', () => {
    const r = buildSet({ ...base, isWarmup: true, weightKg: 20, reps: 10, rir: 3, note: null });
    expect(r.ok && r.entry.row).toMatchObject({ isWarmup: true, rir: null });
  });

  it.each([
    [{ weightKg: null, reps: 8 }, /gewicht/i],
    [{ weightKg: 30, reps: null }, /reps/i],
    [{ weightKg: -5, reps: 8 }, /gewicht/i],
  ])('ontbrekend of ongeldig %o → duidelijke melding', (input, message) => {
    const r = buildSet({ ...base, rir: null, note: null, ...input });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toMatch(message);
  });
});

describe('gewicht +/– met de stapgrootte van de oefening', () => {
  it.each([
    [30, 1, 2.5, 32.5],
    [30, -1, 2.5, 27.5],
    [1, -1, 2.5, 0],
    [10, 1, 1.25, 11.25],
    [null, 1, 2, 2],
    [null, -1, 2, 0],
  ])('%s %s× stap %s → %s', (value, dir, step, expected) => {
    expect(stepWeight(value, dir as 1 | -1, step)).toBe(expected);
  });
});

describe('training starten', () => {
  it('nieuwe sessie voor de gekozen sjabloondag', () => {
    expect(startSession({ templateDayId: 'd1', now: NOW, newId: () => 'sess' })).toEqual({
      entity: 'sessions',
      row: {
        id: 'sess',
        startedAt: NOW,
        templateDayId: 'd1',
        note: null,
        updatedAt: NOW,
        deletedAt: null,
      },
    });
  });
});

describe('lichaamsgewicht in het logscherm', () => {
  const pullup: ExerciseRow = {
    ...bench,
    id: 'eac9230d-909b-44e4-ad1f-2b202c300553',
    name: 'Pull-up',
    setCount: 1,
  };

  it('zonder historie: gewicht staat op 0 (LG) in plaats van leeg', () => {
    const slots = slotsFor(pullup, [], targetsForSession(pullup, [], [], 'now'), 0);
    expect(slots.map((s) => [s.label, s.defaultWeightKg])).toEqual([['S1', 0]]);
  });

  it('andere oefeningen zonder historie blijven leeg', () => {
    const slots = slotsFor(bench, [], targetsForSession(bench, [], [], 'now'), 0);
    expect(slots.map((s) => s.defaultWeightKg)).toEqual([null, null]);
  });

  it('0 kg is een geldige set (geen extra gewicht)', () => {
    const r = buildSet({
      session: session('now', NOW),
      exercise: pullup,
      setNumber: 1,
      isWarmup: false,
      range: { min: 6, max: 10 },
      weightKg: 0,
      reps: 8,
      rir: null,
      note: null,
      now: NOW,
      newId,
    });
    expect(r.ok && r.entry.row.weightKg).toBe(0);
  });
});

describe('training afronden', () => {
  const sess = session('now', '2026-11-19T09:00:00.000Z');

  it('lege training (geen enkele set): sessie krijgt een tombstone', () => {
    const plan = finishPlan(sess, [], NOW);
    expect(plan.entries).toEqual([
      { entity: 'sessions', row: { ...sess, updatedAt: NOW, deletedAt: NOW } },
    ]);
    expect(plan.message).toMatch(/geen sets.*verwijderd/i);
  });

  it('alleen verwijderde sets telt ook als leeg', () => {
    const plan = finishPlan(sess, [set({ sessionId: 'now', deletedAt: NOW })], NOW);
    expect(plan.entries).toHaveLength(1);
  });

  it('halve training: niets te schrijven (sets staan al lokaal/op de server), wel een telling', () => {
    const sets = [
      set({ id: 'w', sessionId: 'now', isWarmup: true }),
      set({ id: 'a', sessionId: 'now', setNumber: 1 }),
      set({ id: 'b', sessionId: 'now', setNumber: 2 }),
    ];
    const plan = finishPlan(sess, sets, NOW);
    expect(plan.entries).toEqual([]);
    expect(plan.message).toMatch(/2 werksets.*1 opwarmset/);
  });
});
