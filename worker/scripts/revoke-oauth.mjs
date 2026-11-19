// NOODPAD (tot de UI in fase 6): trekt ALLE OAuth-toegangen (connector in claude.ai) in.
//
//   npm run revoke-oauth              → lokale dev-KV (/.wrangler/state)
//   npm run revoke-oauth -- --remote  → PRODUCTIE (Cloudflare KV, binding OAUTH_KV)
//
// Wist alle grants en access tokens; geregistreerde clients blijven. Daarna moet claude.ai
// opnieuw toestemming vragen (met je passkey). Toont alleen aantallen, nooit sleutels.
// Gebruikt alleen wrangler (CLAUDE.md: geen andere tooling).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { revokeAllOAuth } from './oauth-revoke.mjs';

const workerDir = fileURLToPath(new URL('..', import.meta.url));
const remote = process.argv.includes('--remote');
// Remote = ALTIJD productie: het top-level blok heeft geen productie-ID's.
const where = remote
  ? ['--remote', '--env', 'production']
  : ['--local', '--persist-to', '../.wrangler/state'];

function wrangler(args) {
  const result = spawnSync('npx', ['wrangler', ...args], {
    cwd: workerDir,
    encoding: 'utf8',
    shell: true,
  });
  if (result.status !== 0) {
    console.error(result.stderr);
    throw new Error(`wrangler ${args.slice(0, 3).join(' ')} is mislukt (zie hierboven).`);
  }
  return result.stdout;
}

/** Store op basis van wrangler; `kv key list` geeft alle sleutels (wrangler pagineert zelf). */
const store = {
  async list(prefix) {
    const out = wrangler([
      'kv',
      'key',
      'list',
      '--binding',
      'OAUTH_KV',
      '--prefix',
      prefix,
      ...where,
    ]);
    const start = out.indexOf('[');
    return JSON.parse(start >= 0 ? out.slice(start) : '[]').map((k) => k.name);
  },
  async deleteMany(keys) {
    const dir = mkdtempSync(path.join(tmpdir(), 'krachttracker-'));
    const file = path.join(dir, 'keys.json');
    writeFileSync(file, JSON.stringify(keys));
    try {
      wrangler(['kv', 'bulk', 'delete', file, '--binding', 'OAUTH_KV', '--force', ...where]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
};

const { grants, tokens } = await revokeAllOAuth(store);
console.warn(
  `${remote ? 'PRODUCTIE' : 'Lokaal'}: ${grants} OAuth-toegang(en) en ${tokens} access token(s) ingetrokken.` +
    (grants + tokens > 0 ? ' De connector in claude.ai moet opnieuw toestemming vragen.' : ''),
);
