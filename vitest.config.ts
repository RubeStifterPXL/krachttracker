import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const here = import.meta.dirname;

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'core',
          root: './core',
          include: ['test/**/*.test.ts'],
          env: { TZ: 'UTC' },
        },
      },
      {
        // Pure UI-logica van de PWA (geen DOM nodig).
        test: { name: 'web', root: './web', include: ['test/**/*.test.ts'] },
      },
      {
        // Draait in de echte Workers-runtime (Miniflare) met een lokale D1 per test.
        plugins: [
          cloudflareTest(async () => ({
            wrangler: { configPath: path.join(here, 'worker/wrangler.jsonc') },
            miniflare: {
              bindings: {
                // Tests praten met http://localhost (zonder poort).
                APP_ORIGIN: 'http://localhost',
                RP_ID: 'localhost',
                TEST_MIGRATIONS: await readD1Migrations(path.join(here, 'worker/migrations')),
              },
            },
          })),
        ],
        test: {
          name: 'worker',
          root: './worker',
          include: ['test/**/*.test.ts'],
          setupFiles: ['./test/apply-migrations.ts'],
        },
      },
    ],
  },
});
