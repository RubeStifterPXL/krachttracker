import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cloudflare } from '@cloudflare/vite-plugin';

// De Worker draait via de Cloudflare-plugin binnen de Vite-devserver:
// PWA en /api delen dus ook lokaal dezelfde origin (nodig voor de sessiecookie).
// Lokale D1/R2-data staat in /.wrangler/state, dezelfde map als `npm run db:migrate:local`.
export default defineConfig({
  plugins: [
    react(),
    cloudflare({
      configPath: '../worker/wrangler.jsonc',
      persistState: { path: '../.wrangler/state' },
    }),
  ],
});
