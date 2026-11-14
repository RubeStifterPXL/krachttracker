# Krachttracker

Persoonlijke PWA om krachttraining te loggen, met een Claude-connector (MCP).
Specificatie: [CLAUDE.md](CLAUDE.md) · bouwvolgorde: [BOUWPLAN.md](BOUWPLAN.md).

## Mappen
- `core/` — pure domeinlogica (progressie, PR's, volume, batchcalculator, gewicht/fases).
  Geen I/O; gedeeld door web en worker.
- `worker/` — Cloudflare Worker: API, later MCP + OAuth, cron-back-up.
- `web/` — React-PWA (Vite). Wordt als static assets door dezelfde Worker geserveerd.

## Commando's
| Commando | Wat |
| --- | --- |
| `npm install` | afhankelijkheden installeren |
| `npm run dev` | PWA + Worker lokaal op één origin |
| `npm test` | unit tests (`npm run test:watch` om te blijven draaien) |
| `npm run check` | typecheck + lint + tests |
| `npm run build` | productie-build naar `web/dist` |
