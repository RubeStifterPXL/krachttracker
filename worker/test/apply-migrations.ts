import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach } from 'vitest';
import { sha256Hex } from '../src/auth/crypto';
import { TEST_PASSKEY_ID, TEST_SESSION_TOKEN } from './helpers';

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
const AUTH = [
  'passkeys',
  'auth_sessions',
  'auth_challenges',
  'enroll_codes',
  'enroll_grants',
  'rate_limits',
];

const seed = env.TEST_MIGRATIONS.find((m) => m.name.includes('seed_exercises'));
if (!seed) throw new Error('seed-migratie niet gevonden');
// Migraties die de seed bijwerken (namen, stapgrootte): na de seed, in volgorde van naam.
const seedFollowUps = env.TEST_MIGRATIONS.filter((m) =>
  /seed_(names|increments)/.test(m.name),
).sort((a, b) => a.name.localeCompare(b.name));
if (seedFollowUps.length < 2) throw new Error('seed-vervolgmigraties niet gevonden');

const sessionHash = await sha256Hex(TEST_SESSION_TOKEN);

// Elke test start van een verse database: alleen de seed + Nederlandse namen (cursor 2), registratie open,
// en één ingelogde testsessie (hoort bij een nep-passkey) voor de helper `call`.
beforeEach(async () => {
  await env.DB.batch([
    ...[...SYNCED, ...AUTH].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
    env.DB.prepare('UPDATE sync_state SET seq = 0 WHERE id = 1'),
    env.DB.prepare('UPDATE auth_state SET registration_open = 1, enroll_failures = 0 WHERE id = 1'),
    ...seed.queries.map((q) => env.DB.prepare(q)),
    ...seedFollowUps.flatMap((m) => m.queries.map((q) => env.DB.prepare(q))),
    env.DB.prepare(
      `INSERT INTO passkeys (id, public_key, counter, name, created_at)
       VALUES (?1, 'niet-echt', 0, 'testsessie', '2026-01-01T00:00:00.000Z')`,
    ).bind(TEST_PASSKEY_ID),
    env.DB.prepare(
      `INSERT INTO auth_sessions (token_hash, passkey_id, created_at, refreshed_at, expires_at)
       VALUES (?1, ?2, ?3, ?3, '2999-01-01T00:00:00.000Z')`,
    ).bind(sessionHash, TEST_PASSKEY_ID, new Date().toISOString()),
  ]);
});
