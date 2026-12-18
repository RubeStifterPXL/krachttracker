import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { unstable_readConfig } from 'wrangler';
import { describe, expect, it } from 'vitest';

/**
 * Een `wrangler deploy` zonder --env mag NOOIT aan productiedata kunnen: echte D1- en
 * KV-ID's staan uitsluitend in env.production; het top-level blok heeft alleen lokale
 * placeholders. Gelezen met de config-lezer van wrangler zelf (zelfde regels als deploy).
 */
const configPath = fileURLToPath(new URL('../../worker/wrangler.jsonc', import.meta.url));
const read = (env?: string) =>
  unstable_readConfig({ config: configPath, ...(env ? { env } : {}) }, { hideWarnings: true });

const PROD_D1 = '0efb9b17-fb7b-4f8c-bc54-24e8745b24a1';
const PROD_KV = ['4587c17063e74657a0aed11718c11548', 'da0df60473ca4e0d91b4eafe2d6721c9'];
const isPlaceholder = (id: string | undefined) =>
  /^(0+|1+)(-0+)*$|^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(id ?? '');

describe('deploy-config: productie-ID’s alleen in env.production', () => {
  it('top-level (default): alleen placeholders, lokale origin', () => {
    const c = read();
    expect(
      c.d1_databases.map((d: { database_id?: string }) => d.database_id).every(isPlaceholder),
    ).toBe(true);
    expect(c.kv_namespaces.map((k: { id?: string }) => k.id).every(isPlaceholder)).toBe(true);
    expect(c.vars.APP_ORIGIN).toBe('http://localhost:5180');
    expect(c.vars.RP_ID).toBe('localhost');
  });

  it('nergens buiten env.production een productie-ID in het bestand', () => {
    const text = readFileSync(configPath, 'utf8');
    const prodBlock = text.indexOf('"production"');
    expect(prodBlock).toBeGreaterThan(0);
    for (const id of [PROD_D1, ...PROD_KV]) {
      expect(text.indexOf(id), id).toBeGreaterThan(prodBlock);
      expect(text.indexOf(id)).toBe(text.lastIndexOf(id)); // precies één keer
    }
  });

  it('env.production: Worker krachttracker, productie-origin, echte D1 en KV', () => {
    const c = read('production');
    expect(c.name).toBe('krachttracker');
    expect(c.vars.APP_ORIGIN).toBe('https://krachttracker.rubestifter.workers.dev');
    expect(c.vars.RP_ID).toBe('krachttracker.rubestifter.workers.dev');
    expect(c.d1_databases).toEqual([
      expect.objectContaining({
        binding: 'DB',
        database_id: PROD_D1,
        database_name: 'fitnesstracker',
      }),
    ]);
    expect(
      Object.fromEntries(
        c.kv_namespaces.map((k: { binding: string; id?: string }) => [k.binding, k.id]),
      ),
    ).toEqual({
      OAUTH_KV: PROD_KV[0],
      BACKUP_KV: PROD_KV[1],
    });
    expect(c.triggers.crons).toEqual(['0 3 * * 1']);
  });

  it('scripts die --remote gebruiken, gaan altijd via --env production', () => {
    for (const file of [
      'worker/scripts/d1.mjs',
      'worker/scripts/revoke-oauth.mjs',
      'worker/scripts/backup-restore.mjs',
      'worker/scripts/backup-file.mjs',
    ]) {
      const src = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
      expect(src, file).toMatch(/\['--remote', '--env', 'production'\]/);
    }
  });

  it('npm run deploy deployt altijd met --env production', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    expect(pkg.scripts.deploy).toBe('node scripts/deploy.mjs');
    const src = readFileSync(new URL('../../scripts/deploy.mjs', import.meta.url), 'utf8');
    expect(src).toMatch(/CLOUDFLARE_ENV: 'production'/);
    expect(src).toMatch(/'deploy',[^\]]*'--env', 'production'/);
  });
});

describe('PowerShell-veilige scripts (PowerShell 5.1 slikt "--" in: dan draait alles lokaal)', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

  it('vaste scripts voor productie en dry-run, zonder "--" op de commandoregel', () => {
    expect(pkg.scripts['reopen-registration:remote']).toBe(
      'node worker/scripts/reopen-registration.mjs --remote',
    );
    expect(pkg.scripts['revoke-oauth:remote']).toBe(
      'node worker/scripts/revoke-oauth.mjs --remote',
    );
    expect(pkg.scripts['deploy:dry-run']).toBe('node scripts/deploy.mjs --dry-run');
    expect(pkg.scripts['restore:remote']).toBe('node worker/scripts/backup-restore.mjs --remote');
    expect(pkg.scripts['backup:file:remote']).toBe('node worker/scripts/backup-file.mjs --remote');
  });

  it('docs en scriptcommentaren raden nergens "npm run x -- --remote/--dry-run" aan', () => {
    for (const file of [
      'CLAUDE.md',
      'BOUWPLAN.md',
      'README.md',
      'scripts/deploy.mjs',
      'worker/scripts/reopen-registration.mjs',
      'worker/scripts/revoke-oauth.mjs',
      'worker/scripts/backup-restore.mjs',
      'worker/scripts/backup-file.mjs',
    ]) {
      const text = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
      expect(text, file).not.toMatch(/npm run [\w:-]+ -- --(remote|dry-run)/);
    }
  });
});
