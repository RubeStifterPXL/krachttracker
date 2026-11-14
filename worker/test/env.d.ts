import type { D1Migration } from 'cloudflare:test';
import type { Env as WorkerEnv } from '../src/env';

declare global {
  namespace Cloudflare {
    interface Env extends WorkerEnv {
      TEST_MIGRATIONS: D1Migration[];
    }
    /** Typeert `exports` uit 'cloudflare:workers' als de exports van src/index.ts. */
    interface GlobalProps {
      mainModule: typeof import('../src/index');
    }
  }
}
