import { describe, expect, it } from 'vitest';
import {
  buildExport,
  crc32,
  CSV_COLUMNS,
  csvFileName,
  ENTITY_NAMES,
  exportToCsvZip,
  exportToJson,
  parseCsvFiles,
  parseExportJson,
  parseImportFile,
  planImport,
  schemaKeys,
  tableToCsv,
  unzipStore,
  utf8Decode,
  utf8Encode,
  zipStore,
  type OutboxEntry,
  type OutboxRow,
} from '../src';

const T = (m: number) => new Date(Date.UTC(2026, 10, 20, 10, m)).toISOString();
const EX = 'c3cc5582-d983-4756-989d-6be611f6088b';

/** Van elke tabel minstens één rij, met lastige waarden (komma, ;, ", regeleinde, unicode). */
const ENTRIES: OutboxEntry[] = [
  {
    entity: 'exercises',
    row: {
      id: EX,
      name: 'Bench press (barbell)',
      incrementKg: 2.5,
      setCount: 2,
      defaultRange: { min: 6, max: 10 },
      sameRangeForAllSets: false,
      setRanges: { '1': { min: 6, max: 8 }, '2': { min: 8, max: 12 } },
      startWeightKg: 32.5,
      primaryMuscles: ['borst'],
      secondaryMuscles: ['triceps', 'schouders'],
      updatedAt: T(1),
      deletedAt: null,
    },
  },
  {
    entity: 'templates',
    row: { id: 'tpl', name: 'PPL; "zwaar"', updatedAt: T(1), deletedAt: null },
  },
  {
    entity: 'templateDays',
    row: {
      id: 'dag',
      templateId: 'tpl',
      name: 'Push',
      position: 0,
      exerciseIds: [EX],
      updatedAt: T(1),
      deletedAt: null,
    },
  },
  {
    entity: 'sessions',
    row: {
      id: 'sessie',
      startedAt: T(0),
      templateDayId: 'dag',
      note: 'Goeie dag\nnieuwe lijn, "citaat"; puntkomma — één',
      updatedAt: T(2),
      deletedAt: null,
    },
  },
  {
    entity: 'sets',
    row: {
      id: 'set-1',
      sessionId: 'sessie',
      exerciseId: EX,
      setNumber: 1,
      isWarmup: false,
      weightKg: 32.5,
      reps: 8,
      rir: null,
      note: null,
      range: { min: 6, max: 8 },
      updatedAt: T(3),
      deletedAt: null,
    },
  },
  {
    entity: 'sets',
    row: {
      id: 'set-weg',
      sessionId: 'sessie',
      exerciseId: EX,
      setNumber: 2,
      isWarmup: true,
      weightKg: 20,
      reps: 10,
      rir: 2,
      note: ' spaties ',
      range: { min: 8, max: 12 },
      updatedAt: T(4),
      deletedAt: T(4),
    },
  },
  {
    entity: 'bodyweight',
    row: { id: 'bw', date: '2026-11-20', kg: 81.35, updatedAt: T(1), deletedAt: null },
  },
  {
    entity: 'phases',
    row: {
      id: 'cut',
      type: 'cut',
      startDate: '2026-11-01',
      targetKg: null,
      updatedAt: T(1),
      deletedAt: null,
    },
  },
  {
    entity: 'measurements',
    row: {
      id: 'm',
      date: '2026-11-20',
      site: 'arm links',
      cm: 38.2,
      updatedAt: T(1),
      deletedAt: null,
    },
  },
  {
    entity: 'formulas',
    row: {
      id: 'f',
      name: 'Pre-workout',
      ingredients: [
        { name: 'citrulline malaat', gramsPerServing: 10 },
        { name: 'beta-alanine', gramsPerServing: 3.2 },
      ],
      updatedAt: T(1),
      deletedAt: null,
    },
  },
];

const sorted = (list: readonly OutboxEntry[]) =>
  [...list].sort((a, b) => `${a.entity}:${a.row.id}`.localeCompare(`${b.entity}:${b.row.id}`));

describe('export: formaat', () => {
  it('CSV-kolommen = de velden van elk schema (niets vergeten, niets verzonnen)', () => {
    for (const e of ENTITY_NAMES) {
      expect(CSV_COLUMNS[e].map(([k]) => k).sort(), e).toEqual(schemaKeys(e).sort());
    }
  });

  it('bestandsnamen per tabel', () => {
    expect(csvFileName('sets')).toBe('sets.csv');
    expect(csvFileName('templateDays')).toBe('template-days.csv');
  });

  it('CSV voor Excel (BE): BOM, ";" en decimale komma; lastige tekst tussen aanhalingstekens', () => {
    const file = buildExport(ENTRIES, T(9));
    const sets = tableToCsv('sets', file.data.sets);
    expect(sets.startsWith('\uFEFFid;sessionId;')).toBe(true);
    expect(sets).toContain(';32,5;8;;;');
    const sessions = tableToCsv('sessions', file.data.sessions);
    expect(sessions).toContain('"Goeie dag\nnieuwe lijn, ""citaat""; puntkomma — één"');
  });
});

describe('export → import: round-trip identiek', () => {
  it('JSON', () => {
    const json = exportToJson(buildExport(ENTRIES, T(9)));
    const back = parseExportJson(json);
    expect(back.problems).toEqual([]);
    expect(sorted(back.entries)).toEqual(sorted(ENTRIES));
  });

  it('CSV in ZIP (ook tombstones, null, spaties en unicode)', () => {
    const zip = exportToCsvZip(buildExport(ENTRIES, T(9)));
    const back = parseImportFile('krachttracker.zip', zip);
    expect(back.problems).toEqual([]);
    expect(sorted(back.entries)).toEqual(sorted(ENTRIES));
  });

  it('ZIP bevat één CSV per tabel', () => {
    const names = unzipStore(exportToCsvZip(buildExport(ENTRIES, T(9)))).map((f) => f.name);
    expect(names.sort()).toEqual(ENTITY_NAMES.map(csvFileName).sort());
  });

  it('losse CSV met komma als scheidingsteken (Excel met andere instellingen) werkt ook', () => {
    const csv = 'id,date,kg,updatedAt,deletedAt\r\nbw2,2026-11-21,"80,9",' + T(5) + ',\r\n';
    const back = parseCsvFiles([{ name: 'bodyweight.csv', text: csv }]);
    expect(back.problems).toEqual([]);
    expect(back.entries[0]?.row).toMatchObject({ id: 'bw2', kg: 80.9, deletedAt: null });
  });
});

describe('import: controle en last-write-wins', () => {
  it('een ongeldige rij wordt gemeld, de rest gaat door', () => {
    const csv = tableToCsv('bodyweight', [
      { id: 'ok', date: '2026-11-21', kg: 80, updatedAt: T(5), deletedAt: null },
      { id: 'fout', date: '21-11-2026', kg: -3, updatedAt: T(5), deletedAt: null },
    ]);
    const back = parseCsvFiles([{ name: 'bodyweight.csv', text: csv }]);
    expect(back.entries.map((e) => e.row.id)).toEqual(['ok']);
    expect(back.problems).toHaveLength(1);
    expect(back.problems[0]).toMatchObject({ entity: 'bodyweight', id: 'fout' });
  });

  it('geen export / onbekend bestand / andere versie → duidelijke melding, niets geïmporteerd', () => {
    expect(parseExportJson('{"a":1}').problems[0]?.issues[0]?.message).toMatch(/geen export/);
    expect(parseExportJson('nope').problems[0]?.issues[0]?.message).toMatch(/JSON/);
    expect(
      parseExportJson(JSON.stringify({ format: 'krachttracker-export', version: 9, data: {} }))
        .problems[0]?.issues[0]?.message,
    ).toMatch(/versie/);
    const r = parseCsvFiles([{ name: 'iets.csv', text: 'a;b\r\n1;2' }]);
    expect(r.entries).toEqual([]);
    expect(r.problems[0]?.issues[0]?.message).toMatch(/geen tabel/);
  });

  it('oudere export overschrijft nooit nieuwere lokale data; tweede import verandert niets', () => {
    const local = new Map<string, OutboxRow>();
    const lookup = (e: string, id: string) => local.get(`${e}:${id}`);
    // Lokaal is de set al nieuwer bewerkt.
    local.set('sets:set-1', { ...(ENTRIES[4]?.row as OutboxRow), reps: 9, updatedAt: T(30) });

    const first = planImport(ENTRIES, lookup);
    expect(first.toWrite.map((e) => e.row.id)).not.toContain('set-1');
    expect(first.unchanged).toBe(1);
    for (const e of first.toWrite) local.set(`${e.entity}:${e.row.id}`, e.row);

    const second = planImport(ENTRIES, lookup);
    expect(second.toWrite).toEqual([]);
    expect(second.unchanged).toBe(ENTRIES.length);
  });

  it('tombstone in de import verwijdert een oudere levende rij; dubbele id: nieuwste wint', () => {
    const live = { ...(ENTRIES[5]?.row as OutboxRow), updatedAt: T(1), deletedAt: null };
    const plan = planImport(
      [{ entity: 'sets', row: { ...live, reps: 1, updatedAt: T(2) } }, ENTRIES[5] as OutboxEntry],
      () => live,
    );
    expect(plan.toWrite).toHaveLength(1);
    expect(plan.toWrite[0]?.row.deletedAt).toBe(T(4));
  });
});

describe('zip', () => {
  it('CRC-32 standaardvector', () => {
    expect(crc32(utf8Encode('123456789'))).toBe(0xcbf43926);
  });

  it('schrijven en lezen, ook lege bestanden en UTF-8-namen', () => {
    const files = [
      { name: 'a.csv', data: utf8Encode('x;y\r\n1;2') },
      { name: 'leeg.csv', data: new Uint8Array() },
      { name: 'één.csv', data: utf8Encode('é') },
    ];
    const back = unzipStore(zipStore(files));
    expect(back.map((f) => [f.name, utf8Decode(f.data)])).toEqual([
      ['a.csv', 'x;y\r\n1;2'],
      ['leeg.csv', ''],
      ['één.csv', 'é'],
    ]);
  });

  it('beschadigd of gecomprimeerd → fout in de import, geen stille halve import', () => {
    const zip = zipStore([{ name: 'sets.csv', data: utf8Encode('abc') }]);
    const corrupt = zip.slice();
    const at = 31 + 'sets.csv'.length; // byte in de inhoud
    corrupt[at] = (corrupt[at] ?? 0) ^ 0xff;
    expect(parseImportFile('x.zip', corrupt).problems[0]?.issues[0]?.message).toMatch(/CRC/);

    const compressed = zip.slice();
    const central = compressed.length - 22 - 46 - 'sets.csv'.length;
    compressed[central + 10] = 8; // methode = deflate
    expect(parseImportFile('x.zip', compressed).problems[0]?.issues[0]?.message).toMatch(
      /gecomprimeerd/,
    );
    expect(
      parseImportFile('x.zip', utf8Encode('geen zip')).problems[0]?.issues[0]?.message,
    ).toMatch(/ZIP/);
  });
});
