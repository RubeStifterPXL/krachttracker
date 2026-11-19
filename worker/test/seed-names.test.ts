import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { findExercise } from '@fit/core';
import { SEEDED_EXERCISES, sync } from './helpers';

/** Eigen bewerkingen gebeuren altijd NA de hernoeming (2026-11-19). */
const NOW = () => new Date().toISOString();

/**
 * Migratie 0005: alle seed-oefeningen krijgen een Nederlandse naam. UUID's blijven, de oude
 * (Engelse) namen worden aliassen. Alleen onaangeraakte seed-rijen worden hernoemd.
 */
const NL: Record<string, string> = {
  'c3cc5582-d983-4756-989d-6be611f6088b': 'Bankdrukken (stang)',
  'a06f1dc9-6ccd-4e20-8289-3d3f0b7eabbb': 'Schuin bankdrukken (halters)',
  'd5ea7e59-597d-4d18-a110-2e2e81862dd4': 'Bankdrukken (halters)',
  'd76c18ee-e68a-4ca9-8a6a-b372f9c42125': 'Dippen',
  '53360f85-42e6-48ca-81f7-ccd22b3a167d': 'Borstvlinders (kabel)',
  '9a0275b3-1481-4a91-95a9-05ebb3a0ce82': 'Schouderdrukken (stang)',
  '528627e3-6f6a-4eb7-b746-87abe4cfaa78': 'Schouderdrukken (halters)',
  '421a8e44-9dc2-455b-8ffc-9b304e44de33': 'Zijwaarts heffen (halters)',
  '4c6fe62f-eaef-4769-b6d3-096c3bd82162': 'Omgekeerde vlinders',
  'ac883d19-8bd5-4917-92fd-c33626419177': 'Gezichtstrekken (kabel)',
  'eac9230d-909b-44e4-ad1f-2b202c300553': 'Optrekken',
  '1503d619-e5df-4580-9383-2ef4d52c36a3': 'Lattrekken (kabel)',
  'fb7559e3-4ad7-4e98-af5b-d781d384f3a5': 'Roeien (stang)',
  'ac1ffd7a-1bcb-4105-8cd3-10ffb30414ce': 'Roeien (kabel)',
  'ebdc8a9a-25b0-44ac-a87f-884bb9715c15': 'Roeien (halter)',
  'eff387b9-2a47-4c89-8c0d-3753eb990fad': 'Bicepscurl (stang)',
  '9bba4932-301f-4822-a570-cb8d74a8c5b2': 'Bicepscurl (halters)',
  '106b4127-89d0-4f35-9f55-900aa237bf03': 'Hamercurl (halters)',
  'a5ed6131-b71d-468b-a539-b85645cab071': 'Tricepsdrukken (kabel)',
  'd080a539-66bb-4a62-b9b1-6ae5a9307ef7': 'Tricepsstrekken boven het hoofd',
  'bb891807-cb79-43c2-92cc-1e9d62dedc58': 'Tricepsstrekken liggend',
  'cd46cef7-e551-4e01-8e54-715ed8c37ee1': 'Kniebuigen (stang)',
  '7a0c63d0-6bde-49f9-b052-c13d21758f9f': 'Beenpers',
  'd9ba897c-9253-4c9a-ae73-f77039f55480': 'Bulgaarse splitsquat',
  '763946e3-4961-4da8-8836-bf8aef7659ef': 'Beenstrekken',
  '6ddbe903-a436-4472-ae4d-ec5b108c6fd8': 'Roemeens deadliften',
  'c45d771e-0a93-4b47-a87f-e0448b54ed2a': 'Deadliften',
  '67aecaed-48c8-4771-922f-33296798139d': 'Beenbuigen',
  '8cfef1c0-b270-4bd1-a955-be14e35f26c8': 'Heupstoten',
  '76496299-8c26-4392-987d-ca7f6eda59de': 'Kuitheffen',
  'd5ca2577-b2d9-4164-a08c-98b1f31f96fc': 'Buikcrunch (kabel)',
  'fecc507e-0bb4-40d3-aca2-8e61866ffc42': 'Hangend benen heffen',
};
const OLD_ENGLISH = [
  'Cable fly',
  'Overhead press',
  'Lateral raise',
  'Reverse fly',
  'Face pull',
  'Lat pulldown',
  'Cable row',
  'Hammer curl',
  'Triceps pushdown',
  'Skull crusher',
  'Squat',
  'Leg press',
  'Bulgarian split squat',
  'Leg extension',
  'Deadlift',
  'Leg curl',
  'Hip thrust',
  'Cable crunch',
  'Hanging leg raise',
  'Dips',
  'Romanian deadlift',
];

const migration = (part: string) => {
  const m = env.TEST_MIGRATIONS.find((x) => x.name.includes(part));
  if (!m) throw new Error(`migratie ${part} niet gevonden`);
  return m;
};
const rerun = (part: string) => env.DB.batch(migration(part).queries.map((q) => env.DB.prepare(q)));

describe('migratie 0005: Nederlandse seed-namen', () => {
  it('alle 32 seed-oefeningen hebben de Nederlandse naam; UUID-set ongewijzigd', async () => {
    const { changes } = await sync({}, 0);
    expect(changes.exercises).toHaveLength(SEEDED_EXERCISES);
    expect(Object.fromEntries(changes.exercises.map((e) => [e.id, e.name]))).toEqual(NL);
  });

  it('elke oude Engelse naam vindt via de aliassen de juiste oefening', async () => {
    const { changes } = await sync({}, 0);
    for (const name of OLD_ENGLISH) {
      const r = findExercise(changes.exercises, name);
      expect(r.kind, name).toBe('one');
    }
  });

  it('toestellen krijgen de hernoeming via een pull vanaf de oude cursor', async () => {
    const before = await env.DB.prepare('SELECT seq FROM sync_state WHERE id = 1').first<{
      seq: number;
    }>();
    const pulled = await sync({}, 1); // cursor van een toestel dat alleen de seed had
    expect(pulled.changes.exercises.map((e) => e.name)).toContain('Borstvlinders (kabel)');
    expect(pulled.cursor).toBe(before?.seq);
  });

  it('een eigen aanpassing wint: opnieuw toepassen hernoemt een gewijzigde oefening niet', async () => {
    const all = (await sync({}, 0)).changes.exercises;
    const fly = all.find((e) => e.id === '53360f85-42e6-48ca-81f7-ccd22b3a167d');
    await sync({ exercises: [{ ...fly, name: 'Mijn fly', updatedAt: NOW() }] });
    await env.DB.prepare(
      "UPDATE exercises SET name = 'Cable fly', updated_at = '2000-01-01T00:00:00.000Z' WHERE id = 'd5ca2577-b2d9-4164-a08c-98b1f31f96fc'",
    ).run(); // simuleert een nog niet hernoemde seed-rij
    await rerun('seed_names_nl');
    const after = (await sync({}, 0)).changes.exercises;
    expect(after.find((e) => e.id === fly?.id)?.name).toBe('Mijn fly');
    expect(after.find((e) => e.id === 'd5ca2577-b2d9-4164-a08c-98b1f31f96fc')?.name).toBe(
      'Buikcrunch (kabel)',
    );
  });

  it('een verwijderde seed-oefening blijft verwijderd', async () => {
    const all = (await sync({}, 0)).changes.exercises;
    const dips = all.find((e) => e.id === 'd76c18ee-e68a-4ca9-8a6a-b372f9c42125');
    const deletedAt = NOW();
    await sync({ exercises: [{ ...dips, updatedAt: deletedAt, deletedAt }] });
    await rerun('seed_names_nl');
    const after = (await sync({}, 0)).changes.exercises.find((e) => e.id === dips?.id);
    expect(after?.deletedAt).toBe(deletedAt);
  });
});
