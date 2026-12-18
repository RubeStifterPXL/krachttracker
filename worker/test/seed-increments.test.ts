import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { sync } from './helpers';

/**
 * Migratie 0006 (beslissing Rube 2026-11-19): standaard-stapgrootte (incrementKg) van de
 * seed volgens het materiaal in de naam: "(dumbbells)"/"(dumbbell)" = 2 kg, al de rest
 * (barbell, kabel, machine, overig) = 2,5 kg. Eigen aanpassingen winnen (LWW).
 */
const DUMBBELL = new Set([
  'd5ea7e59-597d-4d18-a110-2e2e81862dd4', // Bench press (dumbbells)
  'a06f1dc9-6ccd-4e20-8289-3d3f0b7eabbb', // Incline bench press (dumbbells)
  '528627e3-6f6a-4eb7-b746-87abe4cfaa78', // Shoulder press (dumbbells)
  '421a8e44-9dc2-455b-8ffc-9b304e44de33', // Lateral raise (dumbbells)
  'ebdc8a9a-25b0-44ac-a87f-884bb9715c15', // Row (dumbbell)
  '9bba4932-301f-4822-a570-cb8d74a8c5b2', // Biceps curl (dumbbells)
  '106b4127-89d0-4f35-9f55-900aa237bf03', // Hammer curl (dumbbells)
]);
const LEG_PRESS = '7a0c63d0-6bde-49f9-b052-c13d21758f9f';
const NOW = () => new Date().toISOString();
const exercises = async () => (await sync({}, 0)).changes.exercises;
const rerun = () => {
  const m = env.TEST_MIGRATIONS.find((x) => x.name.includes('seed_increments'));
  if (!m) throw new Error('migratie seed_increments niet gevonden');
  return env.DB.batch(m.queries.map((q) => env.DB.prepare(q)));
};

describe('migratie 0006: standaard-stapgrootte per materiaal', () => {
  it('dumbbells 2 kg, al de rest 2,5 kg; consistent met de naam', async () => {
    for (const e of await exercises()) {
      expect(e.incrementKg, e.name).toBe(DUMBBELL.has(e.id) ? 2 : 2.5);
      expect(/\(dumbbells?\)/.test(e.name), e.name).toBe(DUMBBELL.has(e.id));
    }
  });

  it('toestellen krijgen de nieuwe stap via een pull (bv. Leg press 5 → 2,5)', async () => {
    const pulled = await sync({}, 2); // cursor na seed + namen
    expect(pulled.changes.exercises.find((e) => e.id === LEG_PRESS)?.incrementKg).toBe(2.5);
  });

  it('een eigen aanpassing wint: opnieuw toepassen verandert ze niet', async () => {
    const legPress = (await exercises()).find((e) => e.id === LEG_PRESS);
    await sync({ exercises: [{ ...legPress, incrementKg: 5, updatedAt: NOW() }] });
    await rerun();
    expect((await exercises()).find((e) => e.id === LEG_PRESS)?.incrementKg).toBe(5);
  });

  it('opnieuw toepassen zonder wijzigingen verhoogt server_seq niet voor ongewijzigde rijen', async () => {
    const before = (await sync({}, 0)).cursor;
    await rerun();
    const after = await sync({}, before);
    expect(after.changes.exercises).toEqual([]);
  });
});
