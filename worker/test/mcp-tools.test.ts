import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { mcpHandler } from '../src/mcp/server';
import { BENCH, getJson, sessionRow, setRow, sync, T } from './helpers';

/**
 * Fase 6: de MCP-leestools. Rechtstreeks tegen de MCP-handler (de OAuth-laag ervoor is
 * getest in mcp.test.ts). Elke tool moet hetzelfde antwoorden als de app (/api), want
 * beide gebruiken src/reads.ts + /core.
 */
let rpcId = 0;
async function tool(name: string, args: Record<string, unknown> = {}) {
  const res = await mcpHandler.fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-06-18',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: ++rpcId,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    }),
    env,
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    result: { content: { text: string }[]; isError?: boolean };
  };
  const text = body.result.content[0]?.text ?? '';
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { data, isError: body.result.isError === true };
}

const TEMPLATE = { id: 'tpl-ppl', name: 'PPL', updatedAt: T(0), deletedAt: null };
const PUSH = {
  id: 'dag-push',
  templateId: TEMPLATE.id,
  name: 'Push',
  position: 0,
  exerciseIds: [BENCH],
  updatedAt: T(0),
  deletedAt: null,
};
// Maandag 23 nov 23:30 UTC = dinsdag 24 nov 00:30 in Brussel.
const S1 = sessionRow('sessie-1', '2026-11-23T23:30:00.000Z', { templateDayId: PUSH.id });
const S2 = sessionRow('sessie-2', '2026-11-30T17:00:00.000Z', { templateDayId: PUSH.id });

const weights = Array.from({ length: 21 }, (_, i) => ({
  id: `bw-${i}`,
  date: `2026-11-${String(i + 1).padStart(2, '0')}`,
  kg: Math.round((82 - i * 0.1) * 10) / 10,
  updatedAt: T(1),
  deletedAt: null,
}));

beforeEach(async () => {
  await sync({
    templates: [TEMPLATE],
    templateDays: [PUSH],
    sessions: [S1, S2],
    sets: [
      setRow({ id: 'w1', sessionId: S1.id, isWarmup: true, weightKg: 20, reps: 10 }),
      setRow({ id: 'a1', sessionId: S1.id, setNumber: 1, weightKg: 30, reps: 11, rir: 0 }),
      setRow({ id: 'a2', sessionId: S1.id, setNumber: 2, weightKg: 30, reps: 8, note: 'zwaar' }),
      setRow({ id: 'b1', sessionId: S2.id, setNumber: 1, weightKg: 32.5, reps: 8 }),
      setRow({ id: 'b2', sessionId: S2.id, setNumber: 2, weightKg: 30, reps: 10 }),
    ],
    bodyweight: weights,
    phases: [
      {
        id: 'cut-1',
        type: 'cut',
        startDate: '2026-11-01',
        targetKg: 78,
        updatedAt: T(1),
        deletedAt: null,
      },
    ],
    measurements: [
      { id: 'm1', date: '2026-11-10', site: 'taille', cm: 84.5, updatedAt: T(1), deletedAt: null },
      { id: 'm2', date: '2026-11-10', site: 'borst', cm: 104, updatedAt: T(1), deletedAt: null },
    ],
    formulas: [
      {
        id: 'pre',
        name: 'Pre-workout',
        ingredients: [
          { name: 'citrulline malaat', gramsPerServing: 10 },
          { name: 'beta-alanine', gramsPerServing: 3.2 },
          { name: 'taurine', gramsPerServing: 2.5 },
          { name: 'tyrosine', gramsPerServing: 1.8 },
        ],
        updatedAt: T(1),
        deletedAt: null,
      },
    ],
  });
});

describe('MCP-leestools (fase 6)', () => {
  it('list_templates: schema met dagen en oefeningen in volgorde', async () => {
    const { data } = await tool('list_templates');
    expect(data.templates).toEqual([
      {
        id: 'tpl-ppl',
        name: 'PPL',
        days: [
          {
            id: 'dag-push',
            name: 'Push',
            exercises: [{ id: BENCH, name: 'Bench press (barbell)' }],
          },
        ],
      },
    ]);
  });

  it('get_next_targets per sjabloondag (naam, schema+naam of id) = /api', async () => {
    const api = await getJson(`/api/template-days/${PUSH.id}/targets`);
    for (const q of ['Push', 'ppl  push', 'dag-push', 'pus']) {
      const { data, isError } = await tool('get_next_targets', { template_day: q });
      expect(isError, q).toBe(false);
      expect(data, q).toEqual(api);
    }
    const { data } = await tool('get_next_targets', { template_day: 'Push' });
    expect(data.exercises[0].targets.map((t: any) => t.line)).toEqual([
      'S1 32,5 kg · 6–10',
      'S2 30 kg · 6–10',
    ]);
  });

  it('get_next_targets: precies één van exercise of template_day; onbekende dag = fout', async () => {
    expect((await tool('get_next_targets', {})).isError).toBe(true);
    expect(
      (await tool('get_next_targets', { exercise: 'bench', template_day: 'Push' })).isError,
    ).toBe(true);
    const none = await tool('get_next_targets', { template_day: 'Legs' });
    expect(none.isError).toBe(true);
    expect(none.data.error).toMatch(/list_templates/);
  });

  it('get_exercise_history = /api: nieuwste eerst, met reps, RIR, notities en W-sets', async () => {
    const { data } = await tool('get_exercise_history', { exercise: 'Bench press (barbell)' });
    expect(data).toEqual(await getJson(`/api/exercises/${BENCH}/history`));
    expect(data.sessions.map((s: any) => s.date)).toEqual(['2026-11-30', '2026-11-24']);
    expect(data.sessions[1].sets.map((s: any) => `${s.label} ${s.weightKg}×${s.reps}`)).toEqual([
      'W1 20×10',
      'S1 30×11',
      'S2 30×8',
    ]);
    expect(data.sessions[1].sets[2].note).toBe('zwaar');
  });

  it('get_prs = /api: zwaarste gewicht per aantal reps, opwarmsets tellen niet', async () => {
    const { data } = await tool('get_prs', { exercise: BENCH });
    expect(data).toEqual(await getJson(`/api/exercises/${BENCH}/prs`));
    const byReps = Object.fromEntries(data.prs.map((p: any) => [p.reps, p.weightKg]));
    expect(byReps).toEqual({ 8: 32.5, 10: 30, 11: 30 });
  });

  it('onbekende oefening = fout met verwijzing; dubbelzinnig = kandidaten', async () => {
    for (const name of ['get_exercise_history', 'get_prs']) {
      const r = await tool(name, { exercise: 'zumba' });
      expect(r.isError, name).toBe(true);
      expect(r.data.error, name).toMatch(/list_exercises/);
    }
    const many = await tool('get_prs', { exercise: 'Bankdrukken' });
    expect(many.data.ambiguous).toBe(true);
    expect(many.data.candidates.length).toBeGreaterThan(1);
  });

  it('get_workouts: sessies per Brusselse datum, oudste eerst, met sets per oefening', async () => {
    const { data } = await tool('get_workouts', { from: '2026-11-01', to: '2026-11-30' });
    expect(data.workouts.map((w: any) => [w.date, w.templateDay?.name])).toEqual([
      ['2026-11-24', 'Push'],
      ['2026-11-30', 'Push'],
    ]);
    const first = data.workouts[0].exercises[0];
    expect(first.name).toBe('Bench press (barbell)');
    expect(first.sets.map((s: any) => s.label)).toEqual(['W1', 'S1', 'S2']);
    expect(first.sets[1].rir).toBe(0);
  });

  it('get_workouts: datumgrens in Brusselse tijd; verwijderde sessie telt niet', async () => {
    // 23:30 UTC op 23 nov is al 24 nov in Brussel.
    expect(
      (await tool('get_workouts', { from: '2026-11-23', to: '2026-11-23' })).data.workouts,
    ).toHaveLength(0);
    expect(
      (await tool('get_workouts', { from: '2026-11-24', to: '2026-11-24' })).data.workouts,
    ).toHaveLength(1);
    const gone = '2026-12-01T00:00:00.000Z';
    await sync({ sessions: [{ ...S2, updatedAt: gone, deletedAt: gone }] });
    const { data } = await tool('get_workouts', { from: '2026-11-01', to: '2026-11-30' });
    expect(data.workouts.map((w: any) => w.sessionId)).toEqual(['sessie-1']);
  });

  it('get_workouts: ongeldige datum of from > to = fout', async () => {
    expect((await tool('get_workouts', { from: '24-11-2026' })).isError).toBe(true);
    expect((await tool('get_workouts', { from: '2026-11-30', to: '2026-11-01' })).isError).toBe(
      true,
    );
  });

  it('get_weekly_volume = /api (ISO-week, Brussel); ongeldige week = fout', async () => {
    const { data } = await tool('get_weekly_volume', { week: '2026-W48' });
    expect(data).toEqual(await getJson('/api/volume?week=2026-W48'));
    expect(data.volume.borst).toBe(2); // 2 werksets, opwarmset telt niet
    expect((await tool('get_weekly_volume', { week: 'week 48' })).isError).toBe(true);
  });

  it('get_bodyweight = /api: 7-daags gemiddelde', async () => {
    const { data } = await tool('get_bodyweight', { from: '2026-11-10', to: '2026-11-21' });
    expect(data).toEqual(await getJson('/api/bodyweight?from=2026-11-10&to=2026-11-21'));
    expect(data.points).toHaveLength(12);
    expect(data.points[0].samples).toBe(7);
  });

  it('get_phases: "ligt mijn cut op schema?" = /api, met tempo en weken tot doel', async () => {
    const { data } = await tool('get_phases');
    expect(data.phases).toEqual(await getJson('/api/phases'));
    const cut = data.phases[0];
    expect(cut).toMatchObject({ type: 'cut', current: true, targetKg: 78 });
    expect(cut.progress.onTrack).toBe(true);
    // 7-daags gemiddelde: 82 op 1 nov (1 meting) → 80,3 op 21 nov, over 20 dagen.
    expect(cut.progress.kgPerWeek).toBeCloseTo(-0.6, 5);
    expect(cut.progress.weeksToTarget).toBeGreaterThan(0);
  });

  it('get_measurements = /api, optioneel per plek', async () => {
    const all = await tool('get_measurements', { from: '2026-11-01', to: '2026-11-30' });
    expect(all.data).toEqual(await getJson('/api/measurements?from=2026-11-01&to=2026-11-30'));
    const taille = await tool('get_measurements', {
      from: '2026-11-01',
      to: '2026-11-30',
      site: 'taille',
    });
    expect(taille.data.measurements.map((m: any) => m.cm)).toEqual([84.5]);
  });

  it('calculate_batch: testgeval uit CLAUDE.md via opgeslagen formule en via ingrediënten', async () => {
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
    const byName = await tool('calculate_batch', { formula: 'pre-workout', total_g: 300 });
    expect(byName.data).toEqual({ formula: { id: 'pre', name: 'Pre-workout' }, ...expected });
    const loose = await tool('calculate_batch', {
      total_g: 300,
      ingredients: [
        { name: 'citrulline malaat', gramsPerServing: 10 },
        { name: 'beta-alanine', gramsPerServing: 3.2 },
        { name: 'taurine', gramsPerServing: 2.5 },
        { name: 'tyrosine', gramsPerServing: 1.8 },
      ],
    });
    expect(loose.data).toEqual({ formula: null, ...expected });
  });

  it('calculate_batch: onbekende formule noemt de opgeslagen formules; beide of geen = fout', async () => {
    const r = await tool('calculate_batch', { formula: 'eiwit', total_g: 300 });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/Pre-workout/);
    expect((await tool('calculate_batch', { total_g: 300 })).isError).toBe(true);
  });

  it('alle leestools samen veranderen niets aan de database', async () => {
    const fingerprint = async () =>
      JSON.stringify(
        (
          await env.DB.batch([
            env.DB.prepare('SELECT seq FROM sync_state'),
            env.DB.prepare('SELECT count(*) AS n, max(updated_at) AS u FROM sets'),
            env.DB.prepare('SELECT count(*) AS n FROM formulas'),
          ])
        ).map((r) => r.results),
      );
    const before = await fingerprint();
    for (const [name, args] of [
      ['list_templates', {}],
      ['get_next_targets', { template_day: 'Push' }],
      ['get_exercise_history', { exercise: BENCH }],
      ['get_prs', { exercise: BENCH }],
      ['get_workouts', {}],
      ['get_weekly_volume', {}],
      ['get_bodyweight', {}],
      ['get_phases', {}],
      ['get_measurements', {}],
      ['calculate_batch', { formula: 'Pre-workout', total_g: 300 }],
    ] as const) {
      expect((await tool(name, args)).isError, name).toBe(false);
    }
    expect(await fingerprint()).toBe(before);
  });
});
