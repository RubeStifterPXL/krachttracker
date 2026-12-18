import 'fake-indexeddb/auto';
import { parseExportJson, type OutboxEntry } from '@fit/core';
import { describe, expect, it } from 'vitest';
import { openLocalDb, readOutbox, writeRows, allLocalEntries } from '../src/data/store';
import { exportData, importFile } from '../src/data/transfer';

let n = 0;
const fresh = () => openLocalDb(`kt-transfer-${++n}-${Date.now()}`);
const T = (m: number) => new Date(Date.UTC(2026, 10, 20, 10, m)).toISOString();
const bw = (id: string, kg: number, m: number, deletedAt: string | null = null): OutboxEntry => ({
  entity: 'bodyweight',
  row: { id, date: '2026-11-20', kg, updatedAt: T(m), deletedAt },
});

/** Vergelijkt inhoud, niet de volgorde van de sleutels (zod zet ze in schemavolgorde). */
const sortRows = (list: OutboxEntry[]) =>
  [...list].sort((a, b) => `${a.entity}:${a.row.id}`.localeCompare(`${b.entity}:${b.row.id}`));

describe('export/import op het toestel (fase 5)', () => {
  for (const format of ['json', 'csv'] as const) {
    it(`${format}: export van toestel A → import op leeg toestel B = identiek, en gaat naar de outbox`, async () => {
      const a = await fresh();
      await writeRows(a, [bw('x', 81.4, 1), bw('y', 80.9, 2), bw('weg', 82, 3, T(3))]);
      const out = await exportData(a, format, '2026-12-18T10:00:00.000Z');
      expect(out.rows).toBe(3);
      expect(out.fileName).toBe(
        format === 'json' ? 'krachttracker-2026-12-18.json' : 'krachttracker-2026-12-18-csv.zip',
      );

      const b = await fresh();
      const result = await importFile(b, (e) => writeRows(b, e), out.fileName, out.bytes);
      expect(result).toEqual({ written: 3, unchanged: 0, problems: [] });
      expect(sortRows(await allLocalEntries(b))).toEqual(sortRows(await allLocalEntries(a)));
      // Geïmporteerde rijen gaan mee met de volgende sync.
      expect((await readOutbox(b)).map((e) => e.row.id).sort()).toEqual(['weg', 'x', 'y']);
    });
  }

  it('opnieuw importeren verandert niets; een oudere export overschrijft geen nieuwere data', async () => {
    const db = await fresh();
    await writeRows(db, [bw('x', 81.4, 1)]);
    const old = await exportData(db, 'json', '2026-12-18T10:00:00.000Z');
    await writeRows(db, [bw('x', 79.9, 20)]); // later bewerkt

    const again = await importFile(db, (e) => writeRows(db, e), old.fileName, old.bytes);
    expect(again).toEqual({ written: 0, unchanged: 1, problems: [] });
    const [row] = (await allLocalEntries(db)).map((e) => e.row);
    expect(row).toMatchObject({ kg: 79.9 });
  });

  it('ongeldig bestand: niets opgeslagen, wel een melding', async () => {
    const db = await fresh();
    let saved = 0;
    const result = await importFile(
      db,
      async (e) => void (saved += e.length),
      'iets.json',
      new TextEncoder().encode('{"hallo":1}'),
    );
    expect(saved).toBe(0);
    expect(result.written).toBe(0);
    expect(result.problems[0]?.issues[0]?.message).toMatch(/geen export/);
  });

  it('de JSON-export is leesbaar met het formaat uit /core', async () => {
    const db = await fresh();
    await writeRows(db, [bw('x', 81.4, 1)]);
    const out = await exportData(db, 'json', '2026-12-18T10:00:00.000Z');
    const parsed = parseExportJson(new TextDecoder().decode(out.bytes));
    expect(parsed.entries).toHaveLength(1);
  });
});
