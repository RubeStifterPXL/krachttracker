import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cloudflare } from '@cloudflare/vite-plugin';
import { serviceWorker } from './sw-plugin';

// De Worker draait via de Cloudflare-plugin binnen de Vite-devserver:
// PWA en /api delen dus ook lokaal dezelfde origin (nodig voor de sessiecookie).
// Lokale D1/KV-data staat in /.wrangler/state, dezelfde map als `npm run db:migrate:local`.
//
// Eigen, vaste poort (nooit 5173): andere localhost-projecten blijven ongestoord, en
// strictPort zorgt dat Vite nooit stilletjes naar een andere poort (= andere origin) springt.
// Moet gelijk zijn aan APP_ORIGIN in worker/wrangler.jsonc (web/test/ports.test.ts bewaakt dat).
const PORT = 5180;
// Expliciet IPv4: Node bindt "localhost" op Windows alleen aan ::1, terwijl de port
// forwarding van chrome://inspect (gsm-test) naar 127.0.0.1 gaat. De browser op de laptop
// valt bij http://localhost:5180 zelf terug op 127.0.0.1; de origin blijft localhost.
const HOST = '127.0.0.1';

export default defineConfig({
  server: { host: HOST, port: PORT, strictPort: true },
  preview: { host: HOST, port: PORT, strictPort: true },
  plugins: [
    react(),
    serviceWorker(),
    cloudflare({
      configPath: '../worker/wrangler.jsonc',
      persistState: { path: '../.wrangler/state' },
      // Debugger-poort van de Worker: niet de standaard 9229 van andere Node-projecten.
      inspectorPort: 9239,
    }),
  ],
});
