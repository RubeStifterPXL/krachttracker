# Krachttracker

Persoonlijke PWA om krachttraining te loggen, met een Claude-connector (MCP).
Specificatie: [CLAUDE.md](CLAUDE.md) · bouwvolgorde: [BOUWPLAN.md](BOUWPLAN.md).

## Mappen
- `core/` — pure domeinlogica (progressie, PR's, volume, batchcalculator, gewicht/fases) en
  de rijschema's + LWW-regel voor sync. Geen I/O; gedeeld door web en worker.
- `worker/` — Cloudflare Worker: sync-API en lees-endpoints (D1), later MCP + OAuth en de
  cron-back-up. Migraties in `worker/migrations/`.
- `web/` — React-PWA (Vite). Wordt als static assets door dezelfde Worker geserveerd.
- `postman/` — API-scenariotests. De collectie wordt gegenereerd door
  `postman/generate-collection.mjs`; pas dat script aan, niet de JSON.

## Eerste keer
```bash
npm install
npm run db:migrate:local
```

## Commando's
| Commando | Wat |
| --- | --- |
| `npm run dev` | PWA + Worker lokaal op één origin (http://localhost:5180, eigen poort; nooit 5173) |
| `npm run db:migrate:local` | D1-migraties toepassen op de lokale dev-database (`.wrangler/state`) |
| `npm test` | unit tests (core) + Worker-tests tegen een lokale D1 |
| `npm run test:api` | Postman-collectie tegen een draaiende `npm run dev` |
| `npm run check` | typecheck + lint + tests |
| `npm run build` | productie-build naar `web/dist` |

⚠️ De API heeft nog geen authenticatie (komt in fase 3): niet deployen.
