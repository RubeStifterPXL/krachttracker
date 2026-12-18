import { describe, expect, it } from 'vitest';
import { createErrorLog } from '../src/data/local-errors';

/** Lokale opslagfouten: in de Console én blijvend in de UI, ook na herladen. */
function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}

describe('lokale foutenlijst', () => {
  it('een fout komt met naam in de lijst, in de Console en overleeft herladen', () => {
    const storage = memoryStorage();
    const logged: unknown[][] = [];
    const log = createErrorLog(storage, (...a) => logged.push(a));
    const err = Object.assign(new Error('Database has been closed'), {
      name: 'DatabaseClosedError',
    });
    log.add('write', err, '2026-11-19T10:00:00.000Z');
    expect(log.list()).toEqual([
      {
        at: '2026-11-19T10:00:00.000Z',
        op: 'write',
        name: 'DatabaseClosedError',
        message: 'Database has been closed',
      },
    ]);
    expect(String(logged[0]?.[0])).toContain('DatabaseClosedError');
    expect(createErrorLog(storage, () => {}).list()).toHaveLength(1); // na herladen
  });

  it('blijft staan tot de gebruiker wegklikt; abonnees zien elke wijziging', () => {
    const log = createErrorLog(memoryStorage(), () => {});
    const seen: number[] = [];
    log.subscribe((l) => seen.push(l.length));
    log.add('open', new Error('x'));
    log.add('read', 'tekst');
    expect(log.list().map((e) => e.name)).toEqual(['Error', 'Error']);
    log.clear();
    expect(seen).toEqual([1, 2, 0]);
  });

  it('zonder bruikbare localStorage werkt de lijst toch (geheugen + Console)', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    const log = createErrorLog(broken, () => {});
    log.add('write', new Error('x'));
    expect(log.list()).toHaveLength(1);
  });
});
