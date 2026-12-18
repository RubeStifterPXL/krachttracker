// Kleine helpers om wrangler aan te roepen vanuit de scripts (geen andere tooling).
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const workerDir = fileURLToPath(new URL('..', import.meta.url));

/** Draait `npx wrangler …` in /worker; gooit bij een fout (stderr gaat naar de console). */
export function wrangler(args) {
  const result = spawnSync('npx', ['wrangler', ...args], {
    cwd: workerDir,
    encoding: 'utf8',
    shell: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) {
    console.error(result.stderr);
    throw new Error(`wrangler ${args.slice(0, 3).join(' ')} is mislukt (zie hierboven).`);
  }
  return result.stdout;
}

/** JSON uit wrangler-uitvoer (er kan een banner vóór staan). */
export function jsonFrom(out) {
  const start = out.search(/^[[{]/m);
  return JSON.parse(start >= 0 ? out.slice(start) : 'null');
}

/** Eén of meer SQL-statements (gescheiden door ;) → resultaten per statement. */
export function d1Query(sql, where) {
  const out = wrangler([
    'd1',
    'execute',
    'DB',
    '--json',
    '--command',
    JSON.stringify(sql),
    ...where,
  ]);
  return jsonFrom(out).map((r) => r.results);
}
