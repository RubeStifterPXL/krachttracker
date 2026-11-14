import { describe, expect, it } from 'vitest';
import {
  addDays,
  diffDays,
  isoWeekOf,
  isoWeekRange,
  isValidLocalDate,
  prsByReps,
  toLocalDate,
  volumeByWeek,
  weeklyVolume,
  weekOfSession,
  type LoggedSet,
  type MuscleMap,
} from '../src/index';
import { R_6_10, session, shuffled } from './helpers';

describe('datums in Europe/Brussels', () => {
  it('zet UTC om naar de lokale kalenderdag (wintertijd, UTC+1)', () => {
    expect(toLocalDate('2026-11-15T22:30:00Z')).toBe('2026-11-15'); // zo 23:30
    expect(toLocalDate('2026-11-15T23:30:00Z')).toBe('2026-11-16'); // ma 00:30
  });

  it('zet UTC om naar de lokale kalenderdag (zomertijd, UTC+2)', () => {
    expect(toLocalDate('2026-06-28T21:30:00Z')).toBe('2026-06-28'); // zo 23:30
    expect(toLocalDate('2026-06-28T22:30:00Z')).toBe('2026-06-29'); // ma 00:30
  });

  it('ISO-week loopt van maandag t/m zondag', () => {
    expect(isoWeekOf('2026-11-15')).toBe('2026-W46'); // zondag
    expect(isoWeekOf('2026-11-16')).toBe('2026-W47'); // maandag
    expect(isoWeekRange('2026-W47')).toEqual({ start: '2026-11-16', end: '2026-11-22' });
  });

  it('ISO-week rond de jaarwissel', () => {
    expect(isoWeekOf('2025-12-29')).toBe('2026-W01');
    expect(isoWeekOf('2026-01-01')).toBe('2026-W01');
    expect(isoWeekOf('2027-01-01')).toBe('2026-W53');
    expect(isoWeekOf('2027-01-04')).toBe('2027-W01');
    expect(isoWeekRange('2026-W53')).toEqual({ start: '2026-12-28', end: '2027-01-03' });
    expect(() => isoWeekRange('2025-W53')).toThrow(RangeError); // 2025 heeft maar 52 weken
  });

  it('rekent met kalenderdagen', () => {
    expect(addDays('2026-02-27', 2)).toBe('2026-03-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29'); // schrikkeljaar
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(diffDays('2026-01-05', '2026-02-09')).toBe(35);
    expect(isValidLocalDate('2026-02-30')).toBe(false);
    expect(isValidLocalDate('2026-2-3')).toBe(false);
  });
});

describe("PR's per exact aantal reps", () => {
  const history = [
    ...session(0, [[100, 5]]),
    ...session(7, [[100, 5]]), // zelfde gewicht: het eerste PR blijft staan
    ...session(14, [
      [105, 5],
      [90, 8],
    ]),
    ...session(21, [
      [110, 3],
      [0, 0],
    ]), // 0 reps telt niet
    ...session(28, [[95, 5]]), // lichter: geen PR
    ...session(28, [[200, 5]], { exerciseId: 'squat' }),
  ];

  it('geeft het zwaarste gewicht per aantal reps, oplopend op reps', () => {
    expect(prsByReps('bench', history)).toEqual([
      { reps: 3, weightKg: 110, setId: 'sess-0021-bench-s1', date: '2026-01-26' },
      { reps: 5, weightKg: 105, setId: 'sess-0014-bench-s1', date: '2026-01-19' },
      { reps: 8, weightKg: 90, setId: 'sess-0014-bench-s2', date: '2026-01-19' },
    ]);
  });

  it('bij gelijk gewicht wint de vroegste set', () => {
    const [pr] = prsByReps('bench', history.slice(0, 2));
    expect(pr?.setId).toBe('sess-0000-bench-s1');
  });

  it('is onafhankelijk van volgorde en dubbels', () => {
    const expected = prsByReps('bench', history);
    expect(prsByReps('bench', shuffled([...history, ...history], 7))).toEqual(expected);
  });

  it('oefening zonder sets → leeg', () => {
    expect(prsByReps('deadlift', history)).toEqual([]);
  });
});

describe('volume per spiergroep per week', () => {
  const muscles: MuscleMap = {
    bench: { primaryMuscles: ['borst'], secondaryMuscles: ['triceps', 'schouders'] },
    ohp: { primaryMuscles: ['schouders'], secondaryMuscles: ['triceps'] },
    curl: { primaryMuscles: ['biceps'], secondaryMuscles: ['biceps', 'onderarmen'] },
  };

  // dag 0 = maandag 2026-01-05 = week 2026-W02
  const week2 = [
    ...session(0, [
      [80, 8],
      [80, 7],
    ]), // bench, 2 sets
    ...session(2, [[50, 8]], { exerciseId: 'ohp' }),
    ...session(
      6,
      [
        [15, 10],
        [15, 0],
      ],
      { exerciseId: 'curl' },
    ), // zondag; 0 reps telt niet
  ];
  const week3 = session(7, [[80, 9]]);

  it('primaire spiergroep telt 1, secundaire 0,5', () => {
    expect(weeklyVolume([...week2, ...week3], muscles, '2026-W02')).toEqual({
      biceps: 1, // staat ook als secundair, maar telt maar één keer (als primair)
      borst: 2,
      onderarmen: 0.5,
      schouders: 2, // 2 × 0,5 (bench) + 1 (ohp)
      triceps: 1.5, // 2 × 0,5 (bench) + 0,5 (ohp)
    });
    expect(weeklyVolume([...week2, ...week3], muscles, '2026-W03')).toEqual({
      borst: 1,
      schouders: 0.5,
      triceps: 0.5,
    });
  });

  it('week zonder sets → leeg', () => {
    expect(weeklyVolume(week2, muscles, '2026-W10')).toEqual({});
  });

  it('dubbele sync telt een set niet twee keer', () => {
    const doubled = shuffled([...week2, ...week2], 3);
    expect(weeklyVolume(doubled, muscles, '2026-W02')).toEqual(
      weeklyVolume(week2, muscles, '2026-W02'),
    );
  });

  it('weekgrens volgt Brusselse tijd, niet UTC', () => {
    const at = (iso: string, id: string): LoggedSet => ({
      id,
      sessionId: id,
      sessionStartedAt: iso,
      exerciseId: 'bench',
      setNumber: 1,
      isWarmup: false,
      weightKg: 80,
      reps: 8,
      rir: null,
      note: null,
      range: R_6_10,
      updatedAt: iso,
      deletedAt: null,
    });
    // Zondag 23:30 in Brussel → nog week 46.
    const sundayNight = at('2026-11-15T22:30:00Z', 'a');
    // Maandag 00:30 in Brussel (in UTC nog zondag!) → al week 47.
    const mondayNight = at('2026-11-15T23:30:00Z', 'b');

    expect(weekOfSession(sundayNight.sessionStartedAt)).toBe('2026-W46');
    expect(weekOfSession(mondayNight.sessionStartedAt)).toBe('2026-W47');

    const weeks = volumeByWeek([sundayNight, mondayNight], muscles);
    expect(weeks.get('2026-W46')?.get('borst')).toBe(1);
    expect(weeks.get('2026-W47')?.get('borst')).toBe(1);
  });
});
