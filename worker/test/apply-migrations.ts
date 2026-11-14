import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach } from 'vitest';

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

const SYNCED = [
  'exercises',
  'templates',
  'template_days',
  'sessions',
  'sets',
  'bodyweight',
  'phases',
  'measurements',
  'formulas',
];

const seed = env.TEST_MIGRATIONS.find((m) => m.name.includes('seed_exercises'));
if (!seed) throw new Error('seed-migratie niet gevonden');

// Elke test start van een verse database met alleen de seed (cursor 1).
beforeEach(async () => {
  await env.DB.batch([
    ...SYNCED.map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
    env.DB.prepare('UPDATE sync_state SET seq = 0 WHERE id = 1'),
    ...seed.queries.map((q) => env.DB.prepare(q)),
  ]);
});
