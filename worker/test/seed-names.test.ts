import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { findExercise } from '@fit/core';
import { SEEDED_EXERCISES, sync } from './helpers';

/** Eigen bewerkingen gebeuren altijd NA de hernoeming (2026-11-19). */
const NOW = () => new Date().toISOString();

/**
 * Migratie 0005 (beslissing Rube 2026-11-19): alle seed-oefeningen hebben een ENGELSE naam,
 * materiaal consequent tussen haakjes. UUID's blijven; alle huidige en eerdere namen (NL en
 * EN) en Nederlandse zoektermen blijven vindbaar als alias. De UI blijft Nederlands.
 */
const EN: Record<string, string> = {
  'c3cc5582-d983-4756-989d-6be611f6088b': 'Bench press (barbell)',
  'd5ea7e59-597d-4d18-a110-2e2e81862dd4': 'Bench press (dumbbells)',
  'a06f1dc9-6ccd-4e20-8289-3d3f0b7eabbb': 'Incline bench press (dumbbells)',
  'd76c18ee-e68a-4ca9-8a6a-b372f9c42125': 'Dips',
  '53360f85-42e6-48ca-81f7-ccd22b3a167d': 'Cable fly',
  '9a0275b3-1481-4a91-95a9-05ebb3a0ce82': 'Overhead press (barbell)',
  '528627e3-6f6a-4eb7-b746-87abe4cfaa78': 'Shoulder press (dumbbells)',
  '421a8e44-9dc2-455b-8ffc-9b304e44de33': 'Lateral raise (dumbbells)',
  '4c6fe62f-eaef-4769-b6d3-096c3bd82162': 'Reverse fly',
  'ac883d19-8bd5-4917-92fd-c33626419177': 'Face pull (cable)',
  'eac9230d-909b-44e4-ad1f-2b202c300553': 'Pull-up',
  '1503d619-e5df-4580-9383-2ef4d52c36a3': 'Lat pulldown (cable)',
  'fb7559e3-4ad7-4e98-af5b-d781d384f3a5': 'Row (barbell)',
  'ac1ffd7a-1bcb-4105-8cd3-10ffb30414ce': 'Row (cable)',
  'ebdc8a9a-25b0-44ac-a87f-884bb9715c15': 'Row (dumbbell)',
  'eff387b9-2a47-4c89-8c0d-3753eb990fad': 'Biceps curl (barbell)',
  '9bba4932-301f-4822-a570-cb8d74a8c5b2': 'Biceps curl (dumbbells)',
  '106b4127-89d0-4f35-9f55-900aa237bf03': 'Hammer curl (dumbbells)',
  'a5ed6131-b71d-468b-a539-b85645cab071': 'Triceps pushdown (cable)',
  'd080a539-66bb-4a62-b9b1-6ae5a9307ef7': 'Overhead triceps extension',
  'bb891807-cb79-43c2-92cc-1e9d62dedc58': 'Skull crusher',
  'cd46cef7-e551-4e01-8e54-715ed8c37ee1': 'Squat (barbell)',
  '7a0c63d0-6bde-49f9-b052-c13d21758f9f': 'Leg press',
  'd9ba897c-9253-4c9a-ae73-f77039f55480': 'Bulgarian split squat',
  '763946e3-4961-4da8-8836-bf8aef7659ef': 'Leg extension',
  '67aecaed-48c8-4771-922f-33296798139d': 'Leg curl',
  '6ddbe903-a436-4472-ae4d-ec5b108c6fd8': 'Romanian deadlift',
  'c45d771e-0a93-4b47-a87f-e0448b54ed2a': 'Deadlift',
  '8cfef1c0-b270-4bd1-a955-be14e35f26c8': 'Hip thrust',
  '76496299-8c26-4392-987d-ca7f6eda59de': 'Calf raise',
  'd5ca2577-b2d9-4164-a08c-98b1f31f96fc': 'Cable crunch',
  'fecc507e-0bb4-40d3-aca2-8e61866ffc42': 'Hanging leg raise',
};

/** Namen uit de oorspronkelijke seed en het eerdere NL-voorstel: moeten één oefening vinden. */
const PREVIOUS_UNIQUE: [string, string][] = [
  ['Bankdrukken (stang)', 'c3cc5582-d983-4756-989d-6be611f6088b'],
  ['Schuin bankdrukken (dumbbells)', 'a06f1dc9-6ccd-4e20-8289-3d3f0b7eabbb'],
  ['Schuin bankdrukken (halters)', 'a06f1dc9-6ccd-4e20-8289-3d3f0b7eabbb'],
  ['Bankdrukken (halters)', 'd5ea7e59-597d-4d18-a110-2e2e81862dd4'],
  ['Overhead press (stang)', '9a0275b3-1481-4a91-95a9-05ebb3a0ce82'],
  ['Schouderdrukken (dumbbells)', '528627e3-6f6a-4eb7-b746-87abe4cfaa78'],
  ['Lateral raise', '421a8e44-9dc2-455b-8ffc-9b304e44de33'],
  ['Zijwaarts heffen (halters)', '421a8e44-9dc2-455b-8ffc-9b304e44de33'],
  ['Face pull', 'ac883d19-8bd5-4917-92fd-c33626419177'],
  ['Optrekken', 'eac9230d-909b-44e4-ad1f-2b202c300553'],
  ['Lat pulldown', '1503d619-e5df-4580-9383-2ef4d52c36a3'],
  ['Roeien (stang)', 'fb7559e3-4ad7-4e98-af5b-d781d384f3a5'],
  ['Cable row', 'ac1ffd7a-1bcb-4105-8cd3-10ffb30414ce'],
  ['Roeien (kabel)', 'ac1ffd7a-1bcb-4105-8cd3-10ffb30414ce'],
  ['Roeien (dumbbell)', 'ebdc8a9a-25b0-44ac-a87f-884bb9715c15'],
  ['Curl (stang)', 'eff387b9-2a47-4c89-8c0d-3753eb990fad'],
  ['Curl (dumbbells)', '9bba4932-301f-4822-a570-cb8d74a8c5b2'],
  ['Hamercurl (halters)', '106b4127-89d0-4f35-9f55-900aa237bf03'],
  ['Triceps pushdown', 'a5ed6131-b71d-468b-a539-b85645cab071'],
  ['Triceps extension boven het hoofd', 'd080a539-66bb-4a62-b9b1-6ae5a9307ef7'],
  ['Squat', 'cd46cef7-e551-4e01-8e54-715ed8c37ee1'],
  ['Kniebuigen (stang)', 'cd46cef7-e551-4e01-8e54-715ed8c37ee1'],
  ['Roemeense deadlift', '6ddbe903-a436-4472-ae4d-ec5b108c6fd8'],
  ['Deadliften', 'c45d771e-0a93-4b47-a87f-e0448b54ed2a'],
  ['Kuitheffen', '76496299-8c26-4392-987d-ca7f6eda59de'],
  ['Beenpers', '7a0c63d0-6bde-49f9-b052-c13d21758f9f'],
  ['Heupstoten', '8cfef1c0-b270-4bd1-a955-be14e35f26c8'],
  ['Dippen', 'd76c18ee-e68a-4ca9-8a6a-b372f9c42125'],
  ['Borstvlinders (kabel)', '53360f85-42e6-48ca-81f7-ccd22b3a167d'],
];

const migration = (part: string) => {
  const m = env.TEST_MIGRATIONS.find((x) => x.name.includes(part));
  if (!m) throw new Error(`migratie ${part} niet gevonden`);
  return m;
};
const rerun = (part: string) => env.DB.batch(migration(part).queries.map((q) => env.DB.prepare(q)));
const exercises = async () => (await sync({}, 0)).changes.exercises;

describe('migratie 0005: Engelse seed-namen, oude namen als alias', () => {
  it('alle 32 seed-oefeningen hebben de Engelse naam; UUID-set ongewijzigd', async () => {
    const all = await exercises();
    expect(all).toHaveLength(SEEDED_EXERCISES);
    expect(Object.fromEntries(all.map((e) => [e.id, e.name]))).toEqual(EN);
  });

  it.each(PREVIOUS_UNIQUE)('eerdere naam "%s" vindt nog dezelfde oefening', async (name, id) => {
    const r = findExercise(await exercises(), name);
    expect(r.kind === 'one' && r.exercise.id).toBe(id);
  });

  it.each([
    ['kniebuigen', 'cd46cef7-e551-4e01-8e54-715ed8c37ee1'],
    ['lattrekken', '1503d619-e5df-4580-9383-2ef4d52c36a3'],
    ['optrekken', 'eac9230d-909b-44e4-ad1f-2b202c300553'],
    ['kuitheffen', '76496299-8c26-4392-987d-ca7f6eda59de'],
  ])('NL-zoekterm "%s" → één oefening', async (q, id) => {
    const r = findExercise(await exercises(), q);
    expect(r.kind === 'one' && r.exercise.id).toBe(id);
  });

  it.each([
    ['bankdrukken', 3],
    ['roeien', 3],
    ['bicepscurl', 2],
  ])('NL-zoekterm "%s" → %i kandidaten', async (q, n) => {
    const r = findExercise(await exercises(), q);
    expect(r.kind === 'many' && r.candidates.length).toBe(n);
  });

  it('toestellen krijgen de hernoeming via een pull vanaf de oude cursor', async () => {
    const seq = await env.DB.prepare('SELECT seq FROM sync_state WHERE id = 1').first<{
      seq: number;
    }>();
    const pulled = await sync({}, 1); // cursor van een toestel dat alleen de seed had
    expect(pulled.changes.exercises.map((e) => e.name)).toContain('Bench press (barbell)');
    expect(pulled.cursor).toBe(seq?.seq);
  });

  it('een eigen aanpassing wint: opnieuw toepassen hernoemt een gewijzigde oefening niet', async () => {
    const all = await exercises();
    const bench = all.find((e) => e.id === 'c3cc5582-d983-4756-989d-6be611f6088b');
    await sync({ exercises: [{ ...bench, name: 'Mijn bench', updatedAt: NOW() }] });
    await env.DB.prepare(
      "UPDATE exercises SET name = 'Kuitheffen', updated_at = '2000-01-01T00:00:00.000Z' WHERE id = '76496299-8c26-4392-987d-ca7f6eda59de'",
    ).run(); // simuleert een nog niet hernoemde seed-rij
    await rerun('seed_names');
    const after = await exercises();
    expect(after.find((e) => e.id === bench?.id)?.name).toBe('Mijn bench');
    expect(after.find((e) => e.id === '76496299-8c26-4392-987d-ca7f6eda59de')?.name).toBe(
      'Calf raise',
    );
  });

  it('een verwijderde seed-oefening blijft verwijderd', async () => {
    const all = await exercises();
    const lateral = all.find((e) => e.id === '421a8e44-9dc2-455b-8ffc-9b304e44de33');
    const deletedAt = NOW();
    await sync({ exercises: [{ ...lateral, updatedAt: deletedAt, deletedAt }] });
    await rerun('seed_names');
    const after = (await exercises()).find((e) => e.id === lateral?.id);
    expect(after?.deletedAt).toBe(deletedAt);
  });
});
