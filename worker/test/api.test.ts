import { addDays } from '@fit/core';
import { describe, expect, it } from 'vitest';
import { BENCH, call, getJson, sessionRow, setRow, sync, T } from './helpers';

const SQUAT = 'cd46cef7-e551-4e01-8e54-715ed8c37ee1'; // range 5–8, stap 2,5

describe('oefeningen', () => {
  it('lijst bevat de seed; een verwijderde oefening verdwijnt', async () => {
    const before = await getJson<{ id: string }[]>('/api/exercises');
    expect(before).toHaveLength(32);

    const all = await sync({}, 0);
    const bench = all.changes.exercises.find((e) => e.id === BENCH);
    await sync({ exercises: [{ ...bench, updatedAt: T(1), deletedAt: T(1) }] });

    const after = await getJson<{ id: string }[]>('/api/exercises');
    expect(after).toHaveLength(31);
    expect((await call(`/api/exercises/${BENCH}`)).status).toBe(404);
  });

  it('eigen aanpassing aan een seed-oefening wint van de seed', async () => {
    const all = await sync({}, 0);
    const bench = all.changes.exercises.find((e) => e.id === BENCH);
    await sync({
      exercises: [{ ...bench, defaultRange: { min: 8, max: 12 }, updatedAt: T(1) }],
    });
    const body = await getJson(`/api/exercises/${BENCH}/targets`);
    expect(body.targets.map((t: { line: string }) => t.line)).toEqual([
      'S1 — · 8–12',
      'S2 — · 8–12',
    ]);
  });

  it('onbekende oefening → 404', async () => {
    for (const path of ['', '/targets', '/history', '/prs']) {
      const res = await call(`/api/exercises/bestaat-niet${path}`);
      expect(res.status).toBe(404);
    }
  });
});

describe('doelen, historie en PRs', () => {
  const s1 = sessionRow('s1', '2026-01-05T17:00:00.000Z');
  const s2 = sessionRow('s2', '2026-01-12T17:00:00.000Z');
  const history = {
    sessions: [s1, s2],
    sets: [
      setRow({ id: 'w1', sessionId: s1.id, isWarmup: true, weightKg: 20, reps: 15 }),
      setRow({ id: 'a1', sessionId: s1.id, weightKg: 30, reps: 11 }),
      setRow({ id: 'a2', sessionId: s1.id, setNumber: 2, weightKg: 30, reps: 8 }),
      setRow({ id: 'b1', sessionId: s2.id, weightKg: 32.5, reps: 8 }),
      setRow({ id: 'b2', sessionId: s2.id, setNumber: 2, weightKg: 30, reps: 11 }),
      setRow({
        id: 'weg',
        sessionId: s2.id,
        setNumber: 3,
        weightKg: 100,
        reps: 8,
        deletedAt: T(1),
      }),
    ],
  };

  it('doelen met logscherm-regel, zonder vorige reps', async () => {
    await sync(history);
    const body = await getJson(`/api/exercises/${BENCH}/targets`);
    expect(body.exercise).toEqual({ id: BENCH, name: 'Bench press (barbell)' });
    expect(body.targets).toEqual([
      expect.objectContaining({ setNumber: 1, targetWeightKg: 32.5, line: 'S1 32,5 kg · 6–10' }),
      expect.objectContaining({ setNumber: 2, targetWeightKg: 32.5, line: 'S2 32,5 kg · 6–10' }),
    ]);
    expect(JSON.stringify(body)).not.toContain('"reps"');
  });

  it('historie: nieuwste sessie eerst, mét reps en opwarmsets, zonder verwijderde sets', async () => {
    await sync(history);
    const body = await getJson(`/api/exercises/${BENCH}/history`);
    expect(
      body.sessions.map(
        (s: { date: string; sets: { label: string; weightKg: number; reps: number }[] }) => [
          s.date,
          s.sets.map((x) => `${x.label} ${x.weightKg}×${x.reps}`),
        ],
      ),
    ).toEqual([
      ['2026-01-12', ['S1 32.5×8', 'S2 30×11']],
      ['2026-01-05', ['W1 20×15', 'S1 30×11', 'S2 30×8']],
    ]);
  });

  it("PR's zonder opwarmsets en verwijderde sets", async () => {
    await sync(history);
    const body = await getJson(`/api/exercises/${BENCH}/prs`);
    expect(body.prs.map((p: { reps: number; weightKg: number }) => [p.reps, p.weightKg])).toEqual([
      [8, 32.5],
      [11, 30],
    ]);
  });

  it('sjabloondag: doelen per oefening in de volgorde van de dag, gedeeld met andere sjablonen', async () => {
    const day = {
      id: 'dag-a',
      templateId: 'tpl',
      name: 'Push A',
      position: 0,
      exerciseIds: [SQUAT, BENCH, 'onbekend'],
      updatedAt: T(1),
      deletedAt: null,
    };
    await sync({
      ...history,
      templates: [{ id: 'tpl', name: '4-daagse split', updatedAt: T(1), deletedAt: null }],
      templateDays: [day],
    });
    const body = await getJson('/api/template-days/dag-a/targets');
    expect(body.day).toEqual({ id: 'dag-a', name: 'Push A', templateId: 'tpl' });
    expect(body.exercises.map((e: { id: string }) => e.id)).toEqual([SQUAT, BENCH]);
    // De historie van bench kwam uit sessies zonder sjabloon: progressie is per oefening.
    expect(
      body.exercises[1].targets.map((t: { targetWeightKg: number }) => t.targetWeightKg),
    ).toEqual([32.5, 32.5]);
    expect((await call('/api/template-days/bestaat-niet/targets')).status).toBe(404);
  });
});

describe('weekvolume', () => {
  it('telt werksets per spiergroep in Brusselse weken; opwarmsets en verwijderde sets niet', async () => {
    // Maandag 12 jan 00:30 Brussel = zondag 11 jan 23:30 UTC → week 3.
    const late = sessionRow('laat', '2026-01-11T23:30:00.000Z');
    const sunday = sessionRow('zondag', '2026-01-11T10:00:00.000Z');
    const r = await sync({
      sessions: [late, sunday],
      sets: [
        setRow({ id: 'w', sessionId: late.id, isWarmup: true }),
        setRow({ id: 'a', sessionId: late.id }),
        setRow({ id: 'b', sessionId: late.id, setNumber: 2 }),
        setRow({ id: 'weg', sessionId: late.id, setNumber: 3, deletedAt: T(1) }),
        setRow({ id: 'sq', sessionId: late.id, exerciseId: SQUAT, reps: 6 }),
        setRow({ id: 'zo', sessionId: sunday.id }),
      ],
    });

    expect(r.rejected).toEqual([]);

    const w03 = await getJson('/api/volume?week=2026-W03');
    expect(w03).toEqual({
      week: '2026-W03',
      start: '2026-01-12',
      end: '2026-01-18',
      volume: { bilspieren: 0.5, borst: 2, quadriceps: 1, schouders: 1, triceps: 1 },
    });
    const w02 = await getJson('/api/volume?week=2026-W02');
    expect(w02.volume).toEqual({ borst: 1, schouders: 0.5, triceps: 0.5 });
  });

  it('ongeldige week → 400', async () => {
    expect((await call('/api/volume?week=2026-47')).status).toBe(400);
    expect((await call('/api/volume?week=2025-W53')).status).toBe(400);
  });
});

describe('lichaam', () => {
  const bw = (id: string, date: string, kg: number, extra: object = {}) => ({
    id,
    date,
    kg,
    updatedAt: T(1),
    deletedAt: null,
    ...extra,
  });

  it('gewicht met 7-daags gemiddelde; ook op de eerste dag van het venster', async () => {
    await sync({
      bodyweight: [
        bw('a', '2026-03-01', 80),
        bw('b', '2026-03-07', 82),
        bw('c', '2026-03-08', 87),
        bw('weg', '2026-03-08', 99, { deletedAt: T(2), updatedAt: T(2) }),
      ],
    });
    const body = await getJson('/api/bodyweight?from=2026-03-07&to=2026-03-31');
    expect(body.points).toEqual([
      { date: '2026-03-07', kg: 82, avg7: 81, samples: 2 }, // 1 maart telt mee in het venster
      { date: '2026-03-08', kg: 87, avg7: 84.5, samples: 2 },
    ]);
    expect((await call('/api/bodyweight?from=2026-02-30')).status).toBe(400);
  });

  it('fases met voortgang (cut op schema)', async () => {
    const start = '2026-01-05';
    const entries = Array.from({ length: 36 }, (_, i) =>
      bw(`d${i}`, addDays(start, i), 90 - 0.1 * i),
    );
    const before = Array.from({ length: 7 }, (_, i) => bw(`v${i}`, addDays('2025-12-29', i), 90));
    await sync({
      bodyweight: [...before, ...entries],
      phases: [
        {
          id: 'cut',
          type: 'cut',
          startDate: start,
          targetKg: 85,
          updatedAt: T(1),
          deletedAt: null,
        },
        {
          id: 'bulk',
          type: 'bulk',
          startDate: '2026-02-10',
          targetKg: null,
          updatedAt: T(1),
          deletedAt: null,
        },
      ],
    });
    const phases = await getJson('/api/phases');
    expect(phases).toHaveLength(2);
    expect(phases[0]).toMatchObject({
      id: 'cut',
      endDate: '2026-02-09',
      current: false,
      progress: { kgPerWeek: -0.64, onTrack: true, remainingKg: -1.8, weeksToTarget: 2.8 },
    });
    expect(phases[1]).toMatchObject({ id: 'bulk', current: true, progress: null });
  });

  it('omtrekmetingen, filterbaar op plaats', async () => {
    const m = (id: string, date: string, site: string, cm: number) => ({
      id,
      date,
      site,
      cm,
      updatedAt: T(1),
      deletedAt: null,
    });
    await sync({
      measurements: [
        m('1', '2026-03-01', 'taille', 84),
        m('2', '2026-03-01', 'borst', 102),
        m('3', '2026-03-08', 'taille', 83.5),
      ],
    });
    const body = await getJson('/api/measurements?from=2026-03-01&to=2026-03-31&site=taille');
    expect(body.measurements.map((x: { cm: number }) => x.cm)).toEqual([84, 83.5]);
  });
});

describe('batchcalculator', () => {
  const ingredients = [
    { name: 'citrulline malaat', gramsPerServing: 10 },
    { name: 'beta-alanine', gramsPerServing: 3.2 },
    { name: 'taurine', gramsPerServing: 2.5 },
    { name: 'tyrosine', gramsPerServing: 1.8 },
  ];
  const expected = {
    servingG: 17.5,
    servings: 17,
    totalG: 297.5,
    ingredients: [
      { name: 'citrulline malaat', grams: 170 },
      { name: 'beta-alanine', grams: 54.4 },
      { name: 'taurine', grams: 42.5 },
      { name: 'tyrosine', grams: 30.6 },
    ],
  };
  const post = (body: unknown) =>
    call('/api/batch/calculate', { method: 'POST', body: JSON.stringify(body) });

  it('testgeval met losse ingrediënten', async () => {
    const res = await post({ ingredients, totalG: 300 });
    expect(await res.json()).toEqual({ formula: null, ...expected });
  });

  it('testgeval met een opgeslagen formule', async () => {
    await sync({
      formulas: [{ id: 'pre', name: 'Pre-workout', ingredients, updatedAt: T(1), deletedAt: null }],
    });
    const res = await post({ formulaId: 'pre', totalG: 300 });
    expect(await res.json()).toEqual({ formula: { id: 'pre', name: 'Pre-workout' }, ...expected });
  });

  it('fouten', async () => {
    expect((await post({ formulaId: 'bestaat-niet', totalG: 300 })).status).toBe(404);
    expect((await post({ ingredients, totalG: 0 })).status).toBe(400);
    expect((await post({ totalG: 300 })).status).toBe(400);
  });
});

describe('algemeen', () => {
  it('onbekend API-pad → JSON 404, nooit gecachet', async () => {
    const res = await call('/api/bestaat-niet');
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toMatchObject({ error: 'not_found' });
  });
});
