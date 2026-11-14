import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cloudflare } from '@cloudflare/vite-plugin';

// De Worker draait via de Cloudflare-plugin binnen de Vite-devserver:
// PWA en /api delen dus ook lokaal dezelfde origin (nodig voor de sessiecookie).
export default defineConfig({
  plugins: [react(), cloudflare({ configPath: '../worker/wrangler.jsonc' })],
});
