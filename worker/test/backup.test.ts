import {
  createExecutionContext,
  createScheduledController,
  waitOnExecutionContext,
} from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BACKUP_TABLES,
  backupFromSnapshot,
  backupKey,
  keysToPrune,
  parseBackup,
  restoreAllowed,
  restoreStatements,
  rowCounts,
  SNAPSHOT_SQL,
  TARGET_STATE_SQL,
  type Backup,
} from '../scripts/backup-format.mjs';
import { createBackup, runBackup } from '../src/backup';
import { TABLES } from '../src/db/tables';
import worker from '../src/index';
import { BENCH, SEEDED_EXERCISES, sessionRow, setRow, sync, T } from './helpers';

const NOW = Date.UTC(2026, 11, 21, 3, 0); // maandag 21 dec 2026, 03:00 UTC

async function clearBackups() {
  const { keys } = await env.BACKUP_KV.list();
  await Promise.all(keys.map((k) => env.BACKUP_KV.delete(k.name)));
}

/** Database zoals na `migrations apply` op een nieuwe D1: alleen de seed. */
async function emptyDatabase() {
  const seeds = env.TEST_MIGRATIONS.filter((m) => /seed_/.test(m.name)).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  await env.DB.batch([
    ...BACKUP_TABLES.map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
    env.DB.prepare('UPDATE sync_state SET seq = 0 WHERE id = 1'),
    ...seeds.flatMap((m) => m.queries.map((q) => env.DB.prepare(q))),
  ]);
}

async function targetState(): Promise<{ seq: number; userRows: number }> {
  const row = await env.DB.prepare(TARGET_STATE_SQL).first<{ seq: number; userRows: number }>();
  if (!row) throw new Error('geen toestand');
  return row;
}

async function restore(backup: Backup, maxBytes?: number) {
  for (const sql of restoreStatements(backup, maxBytes)) await env.DB.prepare(sql).run();
}

const S = sessionRow('sessie-1', '2026-11-20T17:00:00.000Z', { note: "Rube's 'zware' dag" });

/** Wat data, met een tombstone, een eigen oefening en een notitie met aanhalingstekens. */
async function fillDatabase() {
  await sync({
    sessions: [S],
    sets: [
      setRow({ id: 'a', sessionId: S.id, weightKg: 30, reps: 11, note: "it's ok" }),
      setRow({ id: 'b', sessionId: S.id, setNumber: 2, weightKg: 30, reps: 8 }),
      setRow({ id: 'weg', sessionId: S.id, setNumber: 3, updatedAt: T(1), deletedAt: T(1) }),
    ],
    bodyweight: [{ id: 'bw1', date: '2026-11-20', kg: 81.4, updatedAt: T(2), deletedAt: null }],
  });
  await sync({
    phases: [
      {
        id: 'p1',
        type: 'cut',
        startDate: '2026-11-01',
        targetKg: 78,
        updatedAt: T(3),
        deletedAt: null,
      },
    ],
  });
}

beforeEach(clearBackups);

describe('back-upformaat (puur)', () => {
  it('BACKUP_TABLES = de gesyncte tabellen van de Worker', () => {
    expect([...BACKUP_TABLES].sort()).toEqual(
      Object.values(TABLES)
        .map((t) => t.table)
        .sort(),
    );
  });

  it('sleutel per versie; alleen de nieuwste 8 back-ups blijven, andere sleutels nooit', () => {
    expect(backupKey('2026-12-21T03:00:00.000Z')).toBe('backup:2026-12-21T03:00:00.000Z');
    expect(() => backupKey('gisteren')).toThrow();
    const keys = Array.from({ length: 10 }, (_, i) =>
      backupKey(new Date(Date.UTC(2026, 9, 1 + i * 7)).toISOString()),
    );
    const shuffled = [keys[5], 'iets-anders', ...keys.slice(0, 5), ...keys.slice(6)] as string[];
    expect(keysToPrune(shuffled)).toEqual([keys[0], keys[1]]);
    expect(keysToPrune(keys.slice(0, 8))).toEqual([]);
  });

  it('momentopname uit losse queries (script) = die uit de cron; onvolledig = fout', async () => {
    await fillDatabase();
    const results: unknown[][] = [];
    for (const sql of SNAPSHOT_SQL) results.push((await env.DB.prepare(sql).all()).results);
    const createdAt = new Date(NOW).toISOString();
    expect(backupFromSnapshot(createdAt, results)).toEqual(await createBackup(env.DB, NOW));
    expect(() => backupFromSnapshot(createdAt, results.slice(1))).toThrow(/onvolledig/);
  });

  it('parseBackup weigert vreemde tabellen, kolommen, waarden en een te hoge server_seq', async () => {
    await fillDatabase();
    const good = await createBackup(env.DB, NOW);
    expect(parseBackup(JSON.stringify(good))).toEqual(good);

    const mutate = (f: (b: any) => void) => {
      const b = structuredClone(good) as any;
      f(b);
      return () => parseBackup(JSON.stringify(b));
    };
    expect(() => parseBackup('{niet json')).toThrow(/JSON/);
    expect(mutate((b) => (b.format = 'iets'))).toThrow(/format/);
    expect(mutate((b) => (b.version = 2))).toThrow(/versie/);
    expect(mutate((b) => (b.tables.passkeys = []))).toThrow(/onbekende tabel/);
    expect(mutate((b) => delete b.tables.sets)).toThrow(/ontbreekt/);
    expect(mutate((b) => (b.tables.sets[0]['note; DROP TABLE sets'] = null))).toThrow(/kolomnaam/);
    expect(mutate((b) => (b.tables.sets[0].note = { x: 1 }))).toThrow(/tekst, getal of null/);
    expect(mutate((b) => (b.tables.sets[0].server_seq = b.cursor + 1))).toThrow(/server_seq/);
  });
});

describe('back-up naar KV', () => {
  it('kopie van alle gesyncte tabellen, met tombstones, server_seq en cursor', async () => {
    await fillDatabase();
    const b = await createBackup(env.DB, NOW);
    expect(b).toMatchObject({ format: 'krachttracker-backup', version: 1 });
    expect(b.createdAt).toBe('2026-12-21T03:00:00.000Z');
    expect(b.cursor).toBe(5); // seed 3 + twee pushes
    expect(rowCounts(b)).toMatchObject({
      exercises: SEEDED_EXERCISES,
      sessions: 1,
      sets: 3,
      bodyweight: 1,
      phases: 1,
      templates: 0,
    });
    expect(b.tables.sets?.find((r) => r.id === 'weg')?.deleted_at).toBe(T(1));
    expect(b.tables.phases?.[0]?.server_seq).toBe(5);
  });

  it('cron schrijft een versie en houdt er 8; andere KV-sleutels blijven', async () => {
    for (let i = 0; i < 9; i++) {
      await env.BACKUP_KV.put(
        backupKey(new Date(Date.UTC(2026, 9, 1 + i * 7)).toISOString()),
        '{}',
      );
    }
    await env.BACKUP_KV.put('notitie', 'blijft');

    const ctx = createExecutionContext();
    await worker.scheduled(
      createScheduledController({ scheduledTime: NOW, cron: '0 3 * * 1' }),
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);

    const keys = (await env.BACKUP_KV.list()).keys.map((k) => k.name);
    expect(keys.filter((k) => k.startsWith('backup:'))).toHaveLength(8);
    expect(keys).toContain('backup:2026-12-21T03:00:00.000Z');
    expect(keys).toContain('notitie');
    const stored = parseBackup(await env.BACKUP_KV.get('backup:2026-12-21T03:00:00.000Z'));
    expect(stored.tables.exercises).toHaveLength(SEEDED_EXERCISES);
  });

  it('een tweede back-up op hetzelfde moment overschrijft niets anders', async () => {
    const r1 = await runBackup(env.DB, env.BACKUP_KV, NOW);
    const r2 = await runBackup(env.DB, env.BACKUP_KV, NOW + 1);
    expect(r1.key).not.toBe(r2.key);
    expect((await env.BACKUP_KV.list({ prefix: 'backup:' })).keys).toHaveLength(2);
  });
});

describe('restore', () => {
  it('lege database + restore = exact dezelfde database (rijen, tombstones, cursor)', async () => {
    await fillDatabase();
    await runBackup(env.DB, env.BACKUP_KV, NOW);
    const before = await createBackup(env.DB, NOW);

    await emptyDatabase();
    const backup = parseBackup(await env.BACKUP_KV.get(backupKey(before.createdAt)));
    expect(restoreAllowed(await targetState(), backup)).toEqual({ ok: true });
    await restore(backup);

    const after = await createBackup(env.DB, NOW);
    expect(rowCounts(after)).toEqual(rowCounts(before));
    expect(after).toEqual(before);
    // De data werkt weer zoals voorheen (notitie met aanhalingstekens intact).
    const pulled = await sync({}, 0);
    expect(pulled.changes.sessions[0]?.note).toBe("Rube's 'zware' dag");
    expect(pulled.changes.sets.find((s) => s.id === 'a')).toMatchObject({
      reps: 11,
      note: "it's ok",
    });
  });

  it('in stukken (klein statement-maximum) geeft hetzelfde resultaat', async () => {
    await fillDatabase();
    const before = await createBackup(env.DB, NOW);
    await emptyDatabase();
    const statements = restoreStatements(before, 2_500);
    expect(statements.length).toBeGreaterThan(BACKUP_TABLES.length);
    for (const sql of statements)
      expect(new TextEncoder().encode(sql).length).toBeLessThanOrEqual(2_500);
    await restore(before, 2_500);
    expect(await createBackup(env.DB, NOW)).toEqual(before);
  });

  it('een rij groter dan één statement wordt geweigerd i.p.v. stil overgeslagen', async () => {
    const b = await createBackup(env.DB, NOW);
    expect(() => restoreStatements(b, 300)).toThrow(/te groot/);
  });

  it('toestellen na de restore: achter = gewone pull, voor = fullResync en alles terug', async () => {
    await fillDatabase();
    const backup = await createBackup(env.DB, NOW); // cursor 5
    // Na de back-up synct een toestel nog een set (cursor 6) die dus NIET in de back-up zit.
    const later = setRow({ id: 'na-backup', sessionId: S.id, setNumber: 4, updatedAt: T(9) });
    const afterBackup = await sync({ sets: [later] }, 5);
    expect(afterBackup.cursor).toBe(6);

    await emptyDatabase();
    await restore(backup);

    // Toestel dat op cursor 3 stond (alleen de seed): krijgt precies de rijen 4–5.
    const behind = await sync({}, 3);
    expect(behind.fullResync).toBe(false);
    expect(behind.changes.sets.map((s) => s.id).sort()).toEqual(['a', 'b', 'weg']);

    // Toestel op cursor 6: onbekend → fullResync; het pusht alles opnieuw en de set is terug.
    const ahead = await sync({}, 6);
    expect(ahead.fullResync).toBe(true);
    await sync({ sets: [later] }, ahead.cursor);
    const all = await sync({}, 0);
    expect(all.changes.sets.map((s) => s.id).sort()).toEqual(['a', 'b', 'na-backup', 'weg']);
  });

  it('weigert een database die al data heeft of een verdere cursor', async () => {
    await fillDatabase();
    const backup = await createBackup(env.DB, NOW);
    const full = restoreAllowed(await targetState(), backup);
    expect(full.ok).toBe(false);

    await emptyDatabase();
    await sync({ exercises: [] }); // geen push → cursor blijft 3
    expect(restoreAllowed(await targetState(), backup).ok).toBe(true);
    const old = { ...backup, cursor: 2 };
    expect(restoreAllowed(await targetState(), old)).toMatchObject({ ok: false });
  });

  it('seed-rij met dezelfde updated_at krijgt de server_seq uit de back-up (exacte kopie)', async () => {
    await fillDatabase();
    const backup = await createBackup(env.DB, NOW);
    // In productie liepen de seed-migraties op een ander moment: andere server_seq.
    for (const row of backup.tables.exercises ?? []) row.server_seq = backup.cursor;
    // createBackup sorteert op (server_seq, id).
    backup.tables.exercises?.sort((a, b) => (a.id < b.id ? -1 : 1));
    await emptyDatabase();
    await restore(backup);
    expect(await createBackup(env.DB, NOW)).toEqual(backup);
  });

  it('seed-oefening die na de back-up in de migraties nieuwer werd, blijft nieuwer (LWW)', async () => {
    const backup = await createBackup(env.DB, NOW);
    const bench = backup.tables.exercises?.find((r) => r.id === BENCH);
    if (!bench) throw new Error('bench ontbreekt');
    bench.name = 'Oude naam';
    bench.updated_at = '2020-01-01T00:00:00.000Z';
    await emptyDatabase();
    await restore(backup);
    const row = await env.DB.prepare('SELECT name FROM exercises WHERE id = ?1')
      .bind(BENCH)
      .first();
    expect(row?.name).toBe('Bench press (barbell)');
  });
});
