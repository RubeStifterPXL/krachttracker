# Bouwplan — Persoonlijke Krachttracker + Claude-connector

Zie CLAUDE.md voor de volledige specificatie. Dit bestand beschrijft de bouwvolgorde.
Elke fase eindigt met een testbaar resultaat (✅).

## Architectuurprincipes (vastgelegd 2026-11-14)
- **Eén Worker met static assets** (geen Pages): PWA, REST-API en MCP op dezelfde origin;
  sessiecookie `SameSite=Strict`, `HttpOnly`, `Secure`, geen CORS.
- **Progressie is afgeleid, nooit opgeslagen.** Doelgewicht, misser-teller en actieve
  rep-range zijn de uitkomst van een pure functie over de sethistorie van een oefening.
  D1 bewaart alleen feiten (gelogde sets + config). Client (offline) en Worker draaien
  dezelfde `/core`-code → identiek resultaat.
- **Range-snapshot per gelogde set:** elke set bewaart de `rep_min`/`rep_max` die voor die
  sessie gold. Zo kan de pure functie een range-wijziging detecteren (→ teller reset) en
  geldt een nieuwe range vanzelf pas vanaf de volgende sessie.
- **Deterministische volgorde:** historie sorteren op (sessiedatum lokaal, sessie-starttijd,
  sessie-UUID). Sync-volgorde maakt dus niet uit; dedup op client-UUID maakt dubbele sync
  onschadelijk.
- **Tijd:** timestamps in UTC opgeslagen; datum- en weekberekeningen (ISO-week ma–zo) in
  `Europe/Brussels`.
- **Afwijkend gewicht:** progressie rekent met het écht gelogde gewicht; elke
  gewichtswijziging t.o.v. de vorige sessie reset de misser-teller.
- **Oefening max. 1x per sessie** (v1): validatie in `/core` én API.

---

## Fase 0 — Monorepo-fundament — AFGEROND 2026-11-14
- npm workspaces: `/core` (pure TS), `/worker`, `/web` (React + Vite + TS, PWA).
- TypeScript 6.0 strict (typescript-eslint ondersteunt TS 7 nog niet), Vitest, ESLint,
  Prettier. Git init.
- `wrangler.jsonc`: Worker met static assets, D1-binding, R2-binding, cron-trigger.
- Dev: de Worker draait via `@cloudflare/vite-plugin` binnen de Vite-devserver (één origin).
- ✅ `npm test` en `npm run dev` draaien lokaal.

## Fase 1 — Kernlogica in `/core` (test-first) — AFGEROND 2026-11-14
- `nextTargets(exerciseConfig, history)` — pure functie, per setnummer:
  doelgewicht, actieve range, misser-teller.
- Validatie: oefening max. 1x per sessie.
- PR's per exact aantal reps; volume per spiergroep per ISO-week (Europe/Brussels),
  primair 1 / secundair 0,5.
- Batchcalculator (ROUND, min. 1 portie, 1 decimaal).
- 7-daags voortschrijdend gemiddelde; gewichtsverandering/week per fase.
- Decimale invoer: parser accepteert `,` en `.`.
- ✅ Alle testgevallen uit CLAUDE.md "Done when", plus:
  - afwijkend gewicht gelogd → progressie op gelogd gewicht, teller reset;
  - zelfde historie in willekeurige (geschudde) volgorde → identiek resultaat;
  - dubbele sets (zelfde UUID) → identiek resultaat;
  - weekgrens: zondag 23:30 Brussel telt in die week; maandag 00:30 Brussel (in UTC nog
    zondag) telt al in de volgende week;
  - tweede keer dezelfde oefening in een sessie → validatiefout.

### Keuzes in fase 1 (akkoord 2026-11-14)
- **Opwarmsets** (`isWarmup`): bewaard en zichtbaar in de historie, maar genegeerd door
  progressie, PR's en weekvolume. Eigen nummering (W1, W2, …), dus W1 en S1 botsen niet.
- **Geen historie voor een set** → doel = `startWeightKg` van de oefening, anders geen doel
  (logscherm toont "S1 — · 6–10" en je kiest zelf). Geldt ook voor een set die later is
  toegevoegd.
- **Genegeerde verlaging/verhoging:** na elke verhoging of verlaging door de regels begint
  de misser-teller opnieuw, ook als je daarna toch hetzelfde gewicht logt.
- **Harde set** = elke gelogde werkset met ≥ 1 rep. Staat een spiergroep bij een oefening zowel
  primair als secundair, dan telt ze 1 (niet 1,5).
- **PR bij gelijk gewicht:** de vroegste set houdt het PR.
- **Tempo per fase:** (7-daags gemiddelde op de laatste meting − 7-daags gemiddelde op de
  eerste meting in de fase) / dagen × 7; pas vanaf 7 dagen data. "Op schema" = het
  gemiddelde beweegt in de richting van de fase; met doelgewicht ook weken-tot-doel.
- **Bewerkte set:** zelfde id, nieuwste `updatedAt` wint. Verwijderen (tombstones) volgt in
  fase 2.
- **Decimale invoer:** `,` en `.` zijn allebei decimaalteken; duizendtalscheiding wordt
  geweigerd ("1.234,5" is ongeldig).

## Fase 2 — Datamodel + API (Worker + D1) — AFGEROND 2026-11-14
- D1-migraties: exercises (+ range per set), templates, template_days, sessions, sets
  (incl. range-snapshot en `is_warmup`), bodyweight, phases, measurements, formulas.
  Geen tabel voor afgeleide progressie.
- **Enige harde sleutel = client-UUID.** Geen UNIQUE op (sessie, oefening, is_warmup,
  setnummer) en geen foreign keys: sync-volgorde is willekeurig. Slot-conflicten lost de
  canonieke historie in `/core` op (nieuwste wint).
- Elke gesyncte rij heeft `updated_at` (client, ISO-8601 UTC met ms) en `deleted_at`
  (tombstone, anders NULL). Verwijderen = tombstone, nooit een echte DELETE.
- **Sync** (`POST /api/sync`) = upsert per UUID, last-write-wins op `updated_at`: een oudere
  write overschrijft nooit een nieuwere, ook geen tombstone. Bij gelijke `updated_at` wint
  een tombstone; verder blijft de bestaande rij staan. `updated_at` meer dan 10 min in de
  toekomst wordt geweigerd (anders blokkeert één verkeerde klok alle latere edits).
  Pull via een oplopende `server_seq`-cursor.
- `/core` negeert rijen met `deleted_at` bij progressie, PR's en volume.
- Alle writes lopen via dezelfde upsert-functie (later ook de MCP-tools); de REST-routes
  in deze fase zijn alleen-lezen + de pure batchcalculator.
- Seed: basis-oefeningenbibliotheek (vaste UUID's, `updated_at` in het verleden zodat
  eigen aanpassingen altijd winnen).
- ⚠️ Nog zonder auth: niet deployen vóór fase 3.
- ✅ Worker-tests tegen een echte lokale D1, plus een Postman-collectie tegen
  `npm run dev`, incl.:
  - dubbele sync;
  - delete + nieuwe set op hetzelfde slot, in omgekeerde sync-volgorde;
  - oude retry ná een delete brengt de set niet terug;
  - werkset → opwarmset met hernummering synct zonder fout.

### Stand na fase 2 (afgerond 2026-11-14)
- Upsert = één statement per tabel (`INSERT … SELECT FROM json_each(?) ON CONFLICT(id) DO
  UPDATE … WHERE <LWW>`); push + pull draaien in één atomaire D1-batch (±20 statements per
  sync, ruim onder de limieten van de gratis laag). Eén `server_seq` per push.
- Ongeldige rijen worden per rij geweigerd (`rejected: [{id, reason, …}]`), de rest van de
  push wordt wel overgenomen. `reason: "clock"` → client corrigeert `updated_at` en synct
  opnieuw; `reason: "validation"` → zichtbare foutenlijst in de app, nooit stil weg.
  Een tombstone wordt op vorm gecontroleerd, niet inhoudelijk.
- Cursor groter dan de server kent (bv. na een restore) → `fullResync: true` + alle data;
  de client pusht dan ALLE lokale rijen opnieuw (getest: restore naar oudere DB + client
  met nieuwere data → server weer volledig; rijen van een ander toestel blijven staan).
- Seed is idempotent (vaste UUID's, `INSERT OR IGNORE`, cursor gaat nooit terug).
- Sets van een verwijderde (of nog niet gesyncte) sessie tellen niet mee.
- Endpoints: `POST /api/sync`, `GET /api/exercises[/:id[/targets|/history|/prs]]`,
  `GET /api/template-days/:id/targets`, `GET /api/volume?week=`, `GET /api/bodyweight`,
  `GET /api/phases`, `GET /api/measurements`, `POST /api/batch/calculate`.
- Tests: 40 Worker-tests (Miniflare + echte D1-migraties) en een Postman-collectie
  (`npm run test:api`, 20 requests / 64 assertions) tegen `npm run dev`.
- Nog open, bewust: geen paginering in de pull (voldoende voor jaren data van 1 gebruiker).

## Fase 3 — Auth (passkey)
- WebAuthn via `@simplewebauthn/server` + `/browser`.
- Meerdere passkeys per account. Registratie blijft open tot er **minstens 2** passkeys
  zijn (gsm + laptop) en wordt dan expliciet gesloten.
- **Noodpad:** script `npm run reopen-registration` genereert een eenmalige herstelcode,
  slaat alleen de **SHA-256-hash** op in D1 (nooit de code zelf, nooit gelogd) en toont de
  code één keer in jouw terminal. Code vervalt na gebruik of na 15 min.
- Sessiecookie 1 jaar: `__Host-session`, HttpOnly, Secure, SameSite=Strict, rollend verlengd.
- Alle muterende `/api`-endpoints controleren de Origin-header (CSRF).
- Rate-limit op login (20 / 5 min per IP) en op het inwisselen van een code
  (5 / 15 min per IP, 30 / 15 min over alle IP's).
- ✅ Lokaal: 2 passkeys registreren, registratie dicht, herstelscript heropent één keer.

### ⏸️ OVERDRACHT — fase 3 is HALF AF, gepauzeerd op 2026-11-14 (NIET gecommit)
Laatste commit: `789fde3` (aanvulling fase 2). Alles hieronder staat als ongecommitte
wijziging in de werkmap. **Begin een volgende sessie met `npm run check`.**

**Ontwerpkeuze (wijkt bewust af van "registratie staat open"):** een passkey registreren
vereist ALTIJD een ingelogde sessie óf een eenmalige code, ook bij de allereerste setup.
Anders kan elke bezoeker in het open venster een eigen passkey registreren. Codes komen van
`npm run reopen-registration` (eerste setup + noodpad) of van een ingelogd toestel
(`POST /api/auth/enroll/code`, voor gsm → laptop). `registration_open = 0` blokkeert alles;
sluiten vraagt ≥ 2 passkeys (of `force`). Nog aan Rube voor te leggen en in CLAUDE.md te zetten.

**Klaar en getest (94 Worker-tests groen, incl. mutatiechecks op elke beveiligingsregel):**
- `worker/migrations/0003_auth.sql` — passkeys, sessies, challenges, codes, grants, rate_limits.
- `worker/src/auth/` — `crypto.ts`, `session.ts`, `ratelimit.ts`, `routes.ts`
  (status, enroll/redeem, enroll/code, register/*, login/*, logout, passkeys, registration/close).
- `worker/src/api.ts` — Origin-check, sessie-middleware, 401 buiten de publieke paden.
- `worker/test/auth.test.ts` + `authenticator.ts` (software-passkey) ; `helpers.ts` stuurt
  nu standaard de testsessie + Origin mee.
- `worker/scripts/` — `reopen-registration.mjs` (ook `-- --remote`), `dev-session.mjs`
  (alleen lokaal; token in `.dev-session`, door git genegeerd), `d1.mjs`, `enroll-code.mjs`.
  `reopen-registration` is echt gedraaid tegen `npm run dev`: code inwisselen werkt één keer.

**Nog te doen:**
1. `npm run check` draaien: typecheck van `worker/test` en lint zijn sinds de auth-tests
   NIET meer gedraaid; ook prettier nog niet.
2. `npm run dev:session` nog niet uitgevoerd/getest.
3. Postman: `postman/generate-collection.mjs` aanpassen — op elk verzoek
   `Cookie: __Host-session={{sessionToken}}` en `Origin: {{baseUrl}}`; token uit
   `.dev-session` meegeven (wrapper-script of `--env-var`); requests toevoegen voor
   401 zonder cookie en 403 met vreemde Origin. Daarna `npm run test:api` tegen `npm run dev`.
4. ✅ (2026-11-18) Login-UI in `web/src/auth/`: inloggen, code gebruiken + registreren,
   passkeys tonen/verwijderen, code voor ander toestel, registratie sluiten (met force-
   waarschuwing bij < 2 passkeys), uitloggen. Offline en eerder ingelogd = app opent toch.
   Lokaal getest tot aan de passkey-dialoog (foute code → melding, juiste code → registreren).
   De passkey-dialoog zelf (Windows Hello / gsm) nog door Rube te testen.
5. README + CLAUDE.md bijwerken (auth-keuzes hierboven), fase 3 als afgerond markeren, committen.
6. Door Rube zelf: echte test met passkey op gsm + laptop.

Let op bij shell-commando's: geen backticks of `\u0000` in `node -e`/heredocs (de shell
verminkt ze) — gebruik de Write/Edit-tools voor code.

## Fase 3b — MCP-spike (vóór fase 4)
- `@cloudflare/workers-oauth-provider` in dezelfde Worker; authorize-pagina vereist de
  passkey-sessie uit fase 3 (geen wegwerp-login nodig).
- 1 dummy-tool (bv. `ping` → servertijd + aantal oefeningen).
- Origin-middleware: de CSRF-controle (`api.use('*')` in worker/src/api.ts) geldt alleen
  voor `/api/*`. De OAuth-routes (`/token`, `/register`) en `/mcp` vallen erbuiten: dat is
  verkeer tussen servers (claude.ai → Worker) zonder Origin-header. Ze worden beschermd
  door OAuth: bearer-tokens, PKCE en een vaste redirect-URI. De authorize-pagina
  (`/authorize`) draait in de browser en vraagt de passkey-sessie (cookie SameSite=Strict);
  het toestemmingsformulier (POST) krijgt wel een Origin-controle. Een test bewijst dat
  `/mcp` zonder token 401 geeft en met een geldig token werkt zonder Origin-header.
- Eerste deploy naar Cloudflare (`wrangler login` doe jij zelf).
- Passkeys zijn gebonden aan de RP-ID: de lokale passkey (RP-ID `localhost`) werkt niet
  in productie. Eerste setup in productie = `npm run reopen-registration -- --remote` op
  de remote D1, daarna 2 passkeys registreren (gsm + laptop) vóór de registratie sluit.
- RP-ID en origin komen uit config, niet hardcoded: `APP_ORIGIN` en `RP_ID` in
  `worker/wrangler.jsonc` (lokaal) en `env.production.vars` (productie).
  `worker/src/config.ts` weigert bij ontbrekende of inconsistente waarden.
- Bewuste afweging: de globale lockout op codes (5 foute pogingen in totaal, ongeacht IP)
  kan als DoS op het noodpad gebruikt worden: wie de URL kent, kan de herstelcode steeds
  laten vervallen. Aanvaard voor een app met één gebruiker. Als dat ooit gebeurt: een
  nieuwe code maken met reopen-registration, en desnoods tijdelijk een WAF-regel op
  `/api/auth/enroll/redeem`.
- ✅ Connector toegevoegd in claude.ai (Customize > Connectors), OAuth-flow werkt,
  Claude kan `ping` aanroepen.

## Fase 4 — PWA: kracht loggen, offline-first
- Service worker (app-shell precache), Dexie + sync-queue (retry met backoff).
- Service-worker-regels (2026-11-18):
  * Een nieuwe versie vervangt de oude altijd: `skipWaiting()` + `clients.claim()`, plus
    een melding "Nieuwe versie, herlaad" als er nog een open formulier is (een set die
    halverwege ingevuld is gaat niet verloren). Oude caches met een andere versienaam
    worden in `activate` gewist.
  * Scope = alleen de eigen origin en paden: registreren met `scope: '/'` op de eigen
    poort (5180). `/api/*` wordt NOOIT uit de cache bediend (network-only), zodat sync,
    auth en de sessiecookie altijd de echte server raken.
  * Een service worker geldt per origin (inclusief poort). Een SW van een ander
    localhost-project (bv. op 5173) kan de krachttracker op 5180 dus niet overnemen, en
    omgekeerd. Test: na een nieuwe build toont het toestel binnen één herlaadbeurt de
    nieuwe versie.
- Logscherm: per set "S1 32 kg · 6–10", invoer gewicht/reps/RIR(opt.)/notitie,
  grote +/– (stap = increment_kg / 1 rep). Geen vorige reps.
- Beheer oefeningen (toggle "zelfde range voor alle sets") en sjablonen.
- Historie per oefening, PR's, weekvolume. Dark mode standaard.
- ✅ Volledige workout in vliegtuigmodus gelogd, synct automatisch; doelen offline
  identiek aan server.

## Fase 5 — Lichaam, supplementen, export
- Dagelijks gewicht + 7-daags gemiddelde + grafiek met bulk/cut-zones; fase-instellingen.
- Omtrekmetingen (uitbreidbaar) + grafiek.
- Batchcalculator-UI met opgeslagen formules.
- Export CSV + JSON, en import daarvan.
- ✅ Gewicht en metingen loggen; grafieken tonen correct 7-daags gemiddelde;
  export CSV/JSON is opnieuw te importeren (round-trip identiek);
  invoer accepteert `,` en `.`.

## Fase 6 — Volledige MCP-toolset
- Alle tools uit CLAUDE.md, op dezelfde `/core` + D1-laag.
- ✅ Claude beantwoordt correct "wat is mijn doelgewicht voor bench volgende sessie?"
  en "ligt mijn cut op schema?".

## Fase 7 — Back-up, productie, oplevering
- Wekelijkse cron: volledige JSON-export naar R2 (zelfde formaat als fase 5-export).
- Restore-script, één keer echt getest op een lege D1.
- PWA installeren op gsm; "Done when"-checklist afwerken.
