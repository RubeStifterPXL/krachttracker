/**
 * D1 voor de MCP-server: ALLEEN LEZEN (CLAUDE.md: MCP v1 heeft geen schrijftools).
 * Tweede verdedigingslinie naast "er bestaan geen schrijftools": zelfs een fout in een
 * leestool kan via deze wrapper niets wijzigen. Alleen één SELECT- of WITH…SELECT-statement
 * per prepare; batch/exec/withSession bestaan hier niet.
 */
const WRITE_KEYWORDS =
  /\b(INSERT|UPDATE|DELETE|REPLACE|UPSERT|DROP|ALTER|CREATE|PRAGMA|ATTACH|DETACH|VACUUM|REINDEX|ANALYZE)\b/i;

export class ReadOnlyViolation extends Error {
  constructor(what: string) {
    super(`MCP-database is alleen lezen: ${what} geweigerd.`);
  }
}

function assertReadOnly(sql: string): void {
  const s = sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .trim();
  if (!/^(SELECT|WITH)\b/i.test(s)) throw new ReadOnlyViolation('geen SELECT');
  if (/;\s*\S/.test(s)) throw new ReadOnlyViolation('meerdere statements');
  if (WRITE_KEYWORDS.test(s)) throw new ReadOnlyViolation('schrijfopdracht');
}

export function readOnlyDb(db: D1Database): D1Database {
  const refuse = async (): Promise<never> => {
    throw new ReadOnlyViolation('batch/exec');
  };
  return {
    prepare(sql: string) {
      assertReadOnly(sql);
      return db.prepare(sql);
    },
    batch: refuse,
    exec: refuse,
    dump: refuse,
    withSession() {
      throw new ReadOnlyViolation('withSession');
    },
  } as unknown as D1Database;
}
