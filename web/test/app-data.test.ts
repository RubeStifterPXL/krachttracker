import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { getDb, saveRows, stampNow } from '../src/data/app-data';
import { readOutbox } from '../src/data/store';

/**
 * De schermen schrijven via app-data.ts; die moet de geteste kern (local-app.ts) gebruiken
 * en niet een eigen kopie. Breek je de kern, dan faalt deze test (bewezen 2026-11-19).
 */
describe('app-data gebruikt de kern uit local-app', () => {
  it('saveRows schrijft rij + outbox in de app-database', async () => {
    const now = await stampNow();
    await saveRows([
      {
        entity: 'bodyweight',
        row: { id: 'ad-1', date: '2026-11-19', kg: 82, updatedAt: now, deletedAt: null },
      },
    ]);
    const db = await getDb();
    expect(db.name).toBe('krachttracker');
    expect(await db.table('bodyweight').get('ad-1')).toBeTruthy();
    expect((await readOutbox(db)).map((e) => e.row.id)).toContain('ad-1');
  });
});
