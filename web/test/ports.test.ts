import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * De krachttracker draait op een eigen, vaste poort en raakt geen andere
 * localhost-projecten (bv. een schoolproject op 5173). Alle plekken waar de poort staat,
 * moeten dezelfde waarde gebruiken.
 */
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const PORT = 5180;
const ORIGIN = `http://localhost:${PORT}`;

describe('eigen, vaste poort', () => {
  it('Vite: poort 5180 met strictPort (springt nooit stil naar een andere poort)', () => {
    const vite = read('web/vite.config.ts');
    expect(vite).toMatch(new RegExp(`const PORT = ${PORT};`));
    // IPv4 expliciet: chrome://inspect port forwarding (gsm-test) gaat naar 127.0.0.1.
    expect(vite).toMatch(/const HOST = '127\.0\.0\.1';/);
    expect(vite).toMatch(/server:\s*\{\s*host:\s*HOST,\s*port:\s*PORT,\s*strictPort:\s*true\s*\}/);
    expect(vite).toMatch(/preview:\s*\{\s*host:\s*HOST,\s*port:\s*PORT,\s*strictPort:\s*true\s*\}/);
    expect(vite).toMatch(/inspectorPort:\s*9239\b/);
  });

  it('Worker: APP_ORIGIN en wrangler-dev-poort', () => {
    const wrangler = read('worker/wrangler.jsonc');
    expect(wrangler).toContain(`"APP_ORIGIN": "${ORIGIN}"`);
    expect(wrangler).toMatch(/"dev":\s*\{[^}]*"port":\s*8797/);
  });

  it('Postman en launch.json gebruiken dezelfde poort', () => {
    expect(read('postman/generate-collection.mjs')).toContain(`value: '${ORIGIN}'`);
    expect(read('postman/environments/local.postman_environment.json')).toContain(ORIGIN);
    expect(read('.claude/launch.json')).toMatch(new RegExp(`"port":\\s*${PORT}\\b`));
  });

  it('nergens nog 5173 als instelling (commentaar "nooit 5173" mag)', () => {
    for (const file of [
      'web/vite.config.ts',
      'worker/wrangler.jsonc',
      'postman/generate-collection.mjs',
      'postman/environments/local.postman_environment.json',
      '.claude/launch.json',
      'README.md',
    ]) {
      expect(read(file), file).not.toMatch(/localhost:5173|port["']?\s*[:=]\s*5173/i);
    }
  });
});
