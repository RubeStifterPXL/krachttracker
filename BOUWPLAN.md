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
- `wrangler.jsonc`: Worker met static assets, D1-binding, KV-bindings (OAUTH_KV, BACKUP_KV; R2 geschrapt 2026-11-18), cron-trigger.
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

## Fase 3 — Auth (passkey) — AFGEROND 2026-11-18
- WebAuthn via `@simplewebauthn/server` + `/browser`.
- Meerdere passkeys per account. Registratie blijft open tot er **minstens 2** passkeys
  zijn (gsm + laptop) en wordt dan expliciet gesloten.
- **Noodpad:** script `npm run reopen-registration` genereert een eenmalige herstelcode,
  slaat alleen de **SHA-256-hash** op in D1 (nooit de code zelf, nooit gelogd) en toont de
  code één keer in jouw terminal. Code vervalt na gebruik of na 15 min.
- Sessiecookie 1 jaar: `__Host-kt_session`, HttpOnly, Secure, SameSite=Strict, rollend verlengd.
- Alle muterende `/api`-endpoints controleren de Origin-header (CSRF).
- Rate-limit op login (20 / 5 min per IP) en op het inwisselen van een code
  (5 / 15 min per IP, 30 / 15 min over alle IP's).
- ✅ Lokaal getest door Rube (2026-11-18, Chrome op localhost:5180): inloggen met passkey,
  F5 blijft ingelogd, uitloggen, opnieuw inloggen; schoolproject op 5173 ongestoord.
  Registratie sluiten met ≥ 2 passkeys en het noodpad zijn automatisch getest; met echte
  passkeys op gsm + laptop gebeurt dat in productie (fase 3b).

### ✅ OVERDRACHT — stand na fase 3b (2026-11-19)
**Productie draait:** https://krachttracker.rubestifter.workers.dev, Worker-versie
`7b1cafbd-76b5-4fae-927b-bce6175d6f6d` (= `main` na de merge van `fase-3b-mcp`).
Repo: https://github.com/RubeStifterPXL/krachttracker (PUBLIEK: geen secrets of persoonlijke data committen). Commits op het noreply-adres
`192422798+RubeStifterPXL@users.noreply.github.com` (`git config user.email` lokaal).
`npm run check`: 329 tests groen.

**In productie (Cloudflare, gratis plan, alleen via wrangler):**
- D1 `fitnesstracker` (WEUR), migraties 0001–0004. KV `OAUTH_KV` en `BACKUP_KV`.
  GEEN R2. Echte ID's staan uitsluitend in `env.production` van `worker/wrangler.jsonc`.
- 2 passkeys (Google Wachtwoordmanager, gesynct naar gsm; Windows Hello op laptop);
  registratie gesloten. Nog geen gelogde sets: doelen zijn leeg (`no-history`).
- Connector in claude.ai werkt (OAuth met passkey-toestemming, scope `mcp:read`).
  Getest: `ping` (32 oefeningen); `get_next_targets("bench")` → Bankdrukken (stang);
  `get_next_targets("Bankdrukken")` → 3 kandidaten.

**Werken met productie (details in CLAUDE.md):**
- Deploy ALLEEN `npm run deploy` (check → open migraties = stop → productiebuild →
  configcontrole → `wrangler deploy --env production` → healthcheck). Eerst
  `npm run deploy:dry-run`, dan bevestiging van Rube. Nooit `wrangler deploy` zonder
  `--env production`. Nieuwe migratie: `npm run db:migrate:remote` (na bevestiging).
- Niets aanmaken in Cloudflare zonder bevestiging per stap.
- Noodpaden: `npm run reopen-registration:remote` (passkey-herstel, code alleen in de
  eigen terminal) en `npm run revoke-oauth:remote` (alle connector-toegangen weg).
- Lokaal: `npm run dev` op http://localhost:5180 (luistert op `::1`; curl via
  `http://[::1]:5180`), `npm run test:api` (Postman), `npm run mcp:smoke` (MCP-testclient).

**Wat in fase 3 en 3b gebouwd is (zie ook CLAUDE.md):**
- Passkey-auth (`worker/src/auth/`): registreren alleen met sessie of eenmalige code;
  codes 125 bits, na 5 foute pogingen in totaal vervallen ze; rate-limits in D1;
  Origin-controle op muterende `/api`-routes; RP-ID/origin uit config (fail closed);
  cookies `__Host-kt_session`/`__Host-kt_enroll`. "Annuleren / naar inloggen" op het
  registratiescherm (`POST /api/auth/enroll/cancel`).
- Client-sync-logica in `/core` (`planAfterSync`, `syncedNow`), nog niet gekoppeld aan
  IndexedDB. Login-UI in `web/src/auth/`.
- OAuth + MCP (`worker/src/index.ts`, `worker/src/oauth/`, `worker/src/mcp/`):
  redirect-allowlist (productie alleen de claude.ai-callback), rate-limit op
  `/oauth/register` en `/oauth/token`, toestemmingspagina met Referrer-Policy
  `same-origin`, CSP `form-action` met het redirect-doel en een nonce op elk script.
  MCP alleen lezend (`readOnlyDb`): `ping`, `list_exercises`, `get_next_targets`
  (zoeken op id, naam, deelstring of NL/EN-alias; meerdere treffers = kandidaten).
- Lessen uit productie (2026-11-19): de eerste toestemming faalde door
  `Referrer-Policy: no-referrer` (browser stuurt dan `Origin: null`) en daarna door
  `form-action 'self'` (Chrome controleert ook de redirect). Regressietests bootsen nu de
  echte browser-flow na; bij elke UI-flow ook in een echte browser controleren.

**Open punten die naar later schuiven:**
- Fase 4: client-sync koppelen aan IndexedDB (Dexie), service worker (regels hieronder).
- Fase 6: connector-toegangen tonen + intrekken in Account; meer leestools.
- Fase 7: wekelijkse back-up naar `BACKUP_KV` + restore (de cron-trigger staat al, de
  handler is nog leeg).

### ▶️ VOLGENDE FASE: 4 — PWA (kracht loggen, offline-first)
Begin met `git switch main && git pull`, dan `git switch -c fase-4-pwa` en `npm run check`.
Werkwijze zoals tot nu: kleine stappen, test-first (in `/core` en `web/test`), bewust
breken, commit per punt, CLAUDE.md/BOUWPLAN bijwerken bij elke beslissing. Deploy pas na
dry-run en bevestiging. Zie de sectie "Fase 4" hieronder.

Let op bij shell-commando's: geen backticks of `\u0000` in `node -e`/heredocs (de shell
verminkt ze) — gebruik de Write/Edit-tools voor code.

## Fase 3b — MCP-spike + eerste productie-deploy — AFGEROND 2026-11-19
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
  in productie. Eerste setup in productie = `npm run reopen-registration:remote` op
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
  Claude kan `ping` aanroepen (2026-11-19, ook `list_exercises` en `get_next_targets`).

## Fase 4 — PWA: kracht loggen, offline-first
Opgesplitst (beslissing Rube 2026-11-19); elke deelstap afgerond, getest, gemerged en (na
bevestiging) gedeployd vóór de volgende:
- **4a — minimaal bruikbaar:** één workout loggen vanuit een sjabloon, volledig offline.
  Klaar als: Rube logt een workout op de gsm in vliegtuigmodus en die synct zodra er weer
  verbinding is (getest op productie). Deelstappen (elk test-first, commit per stap):
  1. Lokale opslag: `dexie@4.4.7` (IndexedDB) met dezelfde rijvormen als `/core/rows.ts`
     (incl. `updatedAt`/`deletedAt`), plus outbox, foutenlijst, cursor en clockOffset.
     Tests met `fake-indexeddb`.
  2. Sync-motor: push uit de outbox + pull in één `/api/sync`, `planAfterSync` toepassen,
     pull samenvoegen met `incomingWins`, `syncedNow` voor elke write; triggers: online,
     app openen, na elke gelogde set, retry met backoff. Getest tegen de echte Worker.
  3. Logscherm (één duim): sjabloondag kiezen → per oefening "S1 32 kg · 6–10" uit
     `nextTargets` (lokaal, offline), invoer gewicht/reps/RIR(opt.)/notitie met grote +/–;
     geen vorige reps. Zichtbare foutenlijst voor "validation"-rijen.
  4. Service worker volgens de regels hieronder (precache app-shell, `/api/*` network-only,
     nieuwe versie vervangt de oude), installeerbaar (manifest, iconen).
  5. Deploy + test op de gsm in vliegtuigmodus.
  Beslist (2026-11-19): minimale sjablooneditor in 4a (dag aanmaken, oefening toevoegen en
  verwijderen, sets + één range + stapgrootte per oefening; geldt in alle sjablonen).
  Stand 2026-11-19 (lokaal, op `fase-4-pwa`): stap 1–4 klaar.
  - Lokaal getest in de browser tegen de echte Worker: sjabloon maken, training starten,
    sets loggen (+/– op de stap, W-opwarmsets), herladen = training loopt door.
  - Service worker getest met de gebouwde app (`vite preview`, launch-config `web-preview`):
    server gestopt → app opent uit de cache, set offline gelogd, server terug → set synct.
  - Les: de assetserver stuurt `Vary: Origin`; zonder `ignoreVary` vond de SW de bundel
    offline niet (lege pagina). Regressietest in web/test/sw-routing.test.ts.
  - ✅ Stap 5 (2026-12-18): gsm-test (OnePlus Nord 4, gebouwde app, DevTools Offline):
    sets en gewicht offline gelogd, alles vlot, na online alles gesynct (lokale D1
    gecontroleerd). Les: Vite bond alleen op ::1, de port forwarding gaat naar 127.0.0.1 →
    host 127.0.0.1 in vite.config.ts; bij een vastgelopen forwarding helpt
    `adb reverse tcp:5180 tcp:5180`. Migratie 0006 stond al remote. Fasen 4–7 gemerged
    naar main en gedeployd (versie 0e6bdbb3).
  Nog: PWA op de gsm installeren vanaf productie; UI-wensen van Rube (later).
- **4b:** beheer van oefeningen en sjablonen (incl. toggle "zelfde range voor alle sets")
  + startgewicht per oefening.
- **4c:** historie per oefening met PR's en volume.
- **Stand 4b + 4c (2026-12-18, branch `fase-4bc`, vertrekt van `fase-5-lichaam`):** klaar,
  nog niet in productie.
  - 4c, logica in `web/src/stats/stats.ts` (alles via /core): historie per oefening (nieuwste
    eerst, W vóór S, reps/RIR/notitie, set die het PR houdt gemarkeerd), PR's per aantal
    reps, oefeningen op laatst getraind; weekvolume per ISO-week (ma–zo, Brussel) met
    vorige/volgende week. Schermen "Historie & PR's" en "Weekvolume" (balken met getal).
    Het logscherm toont nog steeds GEEN vorige reps.
  - 4b, één oefening-editor (`web/src/exercises/`) voor eigen én seed-oefeningen: naam,
    stapgrootte, startgewicht, sets, toggle "zelfde range voor alle sets" (uit = range per
    set), primaire/secundaire spiergroepen (ook nieuwe). Verwijderen = tombstone + van alle
    dagen gehaald; gelogde sets blijven. Scherm "Oefeningen".
  - Sjablooneditor: dagen herschikken (posities 0, 1, 2… opnieuw genummerd), hernoemen,
    verwijderen; oefeningen herschikken; "Bewerken" opent de volledige editor (de oude
    snelle Sets/range-editor zette altijd "zelfde range" terug aan en is vervangen);
    nieuwe oefening rechtstreeks vanuit de zoekbalk, komt meteen op de dag.
  - Tests: 6 (stats) + 8 (editor, incl. S1 6–8 / S2 8–12 → 32,5 / 30 via nextTargets);
    bewust gebroken → rood. In de browser getest (gsm-formaat) met testtrainingen via
    import: historie/PR's, weekvolume (borst 2, schouders/triceps 1, opwarmset telt niet),
    oefening met range per set aangemaakt (server = app), dag + oefeningen herschikt,
    hernoemd en verwijderd; testdata via de app zelf weer gewist.

Details:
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
- **Stand 2026-12-18 (branch `fase-5-export`, vertrekt van `fase-6-mcp-lezen`): export en
  import klaar**, nog niet in productie. Gewicht/metingen/batch-UI volgen nog.
  - Formaat (`core/src/export.ts`, puur): JSON = één bestand met alle tabellen; CSV = ZIP
    (`core/src/zip.ts`, zonder afhankelijkheden) met één CSV per tabel, voor Excel (BE):
    BOM, `;`, decimale komma, lijsten/objecten als JSON in de cel, leeg = null. Altijd
    inclusief tombstones, zodat export → import exact dezelfde data geeft.
  - Import (.json, de CSV-ZIP of losse CSV's, ook met `,` als scheidingsteken): elke rij
    door `parseRow`; ongeldige rijen worden getoond en NIET geïmporteerd, de rest wel.
    Daarna last-write-wins tegen de lokale versie (`planImport`): een oudere export
    overschrijft nooit nieuwere data, dubbel importeren verandert niets. Opslaan via
    `saveRows`, dus het gaat mee met de sync.
  - Scherm "Gegevens" (startscherm → "Gegevens (export / import)"), werkt offline.
  - Tests: 14 in /core (round-trip JSON en CSV met lastige tekst, LWW, ZIP met CRC),
    5 in /web op fake-indexeddb (toestel A → toestel B identiek). Bewust gebroken op 3
    plekken → rood. In de browser getest: export 73 rijen (JSON + ZIP), herimport = 146
    ongewijzigd, nieuwe meting via import → op de server, ongeldige rij zichtbaar gemeld,
    tombstone via import → weg op de server; geen consolefouten.
  - Bekend: meldingen van zod zijn deels Engels (bv. "Too small"), zoals al in de
    foutenlijst van de sync.
- **Stand 2026-12-18 (branch `fase-5-lichaam`, vertrekt van `fase-5-export`): lichaam,
  metingen en batchcalculator klaar** (nog niet in productie). Fase 5 is daarmee compleet.
  - Logica puur in `web/src/body/body.ts`: één gewicht per dag en één meting per dag+plek
    (opnieuw invullen = vervangen, zelfde id), fase op dezelfde startdatum = aanpassen,
    plekken genormaliseerd ("Taille " = "taille") en uitbreidbaar door te typen, formules
    met unieke naam; komma én punt; verwijderen = tombstone.
  - Grafiek zonder bibliotheek (`chart.ts` = model, `TimeChart.tsx` = SVG): punten per
    dag, 7-daags gemiddelde als lijn, bulk/cut-zones met label, één y-as, tikken = crosshair
    met waarden; de tabel eronder is de tabelweergave. Kleuren gevalideerd op de kaart
    (#15181d) met de dataviz-validator: lijn #338ced, bulk #00a888, cut #e76624.
  - Schermen Lichaam (gewicht, huidige fase: kg/week, op schema, weken tot doel; fases
    beheren), Metingen, Supplementen (testgeval: 17 porties, 297,5 g, 170,0/54,4/42,5/30,6).
  - Tests: 10 (logica) + 4 (grafiekmodel); bewust gebroken → rood. In de browser getest
    (gsm-formaat) met 35 dagen testgewicht via import: zones, lijn, crosshair, invullen
    met komma vervangt de meting van vandaag, ongeldige invoer gemeld, server = app
    (gemiddelde 79,12, cut op schema), formule aanmaken; testdata daarna weer gewist.

## Fase 6 — Volledige MCP-toolset
- Alle LEEStools uit CLAUDE.md, op dezelfde `/core` + D1-laag (via `readOnlyDb`).
  Schrijftools pas na een nieuwe, expliciete beslissing (CLAUDE.md: MCP v1 alleen lezend).
- **Stand 2026-12-18 (branch `fase-6-mcp-lezen`, vertrekt van `fase-7-backup`):** alle
  leestools gebouwd, nog niet in productie. 12 tools, allemaal `readOnlyHint`:
  `ping`, `list_exercises`, `list_templates` (nieuw: schema's met dagen en oefeningen),
  `get_next_targets` (`exercise` OF `template_day`, naam/schema+naam/id/deelstring),
  `get_exercise_history`, `get_prs`, `get_workouts` (from/to, standaard 30 dagen, datum in
  Brusselse tijd), `get_weekly_volume` (ISO-week, standaard deze week), `get_bodyweight`
  (7-daags gemiddelde), `get_phases` ("ligt mijn cut op schema?": tempo/week, `onTrack`,
  weken tot doel), `get_measurements`, `calculate_batch` (formule op naam of losse
  ingrediënten; rekent alleen).
  - De leeslogica zit nu in `worker/src/reads.ts`, gedeeld door de REST-API en MCP: tests
    bewijzen dat elke tool exact hetzelfde antwoordt als de app (`worker/test/mcp-tools.test.ts`).
  - Bewust gebroken (UTC i.p.v. Brussel, geen deelstring, from > to) → telkens rood.
  - `npm run mcp:smoke` (officiële MCP-client + echte OAuth tegen `npm run dev`) roept elke
    tool aan: alles ok, schrijfpoging geweigerd.
  - ✅ Gedeployd 2026-12-18. Nog: in claude.ai de twee "Done when"-vragen stellen.
- Connector-toegangen tonen + intrekken in Account (2026-11-18): lijst van OAuth-grants
  (client, sinds, laatst gebruikt) via `OAUTH_PROVIDER.listUserGrants('rube')`, knop
  "Intrekken" via `revokeGrant` (trekt ook de tokens in). Let op: een passkey verwijderen
  trekt OAuth-grants NIET in; "Alles intrekken" hoort er dus ook bij.
- **NOODPAD tot deze UI er is (2026-11-18):** `npm run revoke-oauth:remote`
  (productie) of `npm run revoke-oauth` (lokaal). Wist ALLE OAuth-grants en access tokens
  in `OAUTH_KV` via wrangler; clients blijven; toont alleen aantallen. Daarna vraagt
  claude.ai opnieuw toestemming (met je passkey). Kern in `worker/scripts/oauth-revoke.mjs`,
  getest in `worker/test/mcp.test.ts` (token en refresh token werken daarna niet meer) en
  lokaal echt gedraaid (3 grants + 3 tokens ingetrokken, clients bleven).
- Token-levensduur (stand 2026-11-18): access token 1 uur (`accessTokenTTL`), refresh
  token 30 dagen vast vanaf het koppelen (standaard `refreshTokenTTL`, roteert bij elk
  gebruik). Gevolg: de connector in claude.ai vraagt elke 30 dagen opnieuw toestemming.
  **Beslist 2026-12-18 (Rube): SCHUIVEND.** `refreshTokenIdleTTL` = 30 dagen: elke refresh
  zet de vervaldatum op 30 dagen na dat gebruik; pas na 30 dagen niet gebruiken vraagt
  claude.ai opnieuw toestemming. Daarbij bleek dat DCR-clients standaard na een vaste
  90 dagen vervallen (`clientRegistrationTTL`), wat de keuze zou tenietdoen: die staat nu op
  "nooit", en de wekelijkse cron wist clients die > 90 dagen geregistreerd zijn zonder
  levende toegang (`worker/src/oauth/prune.ts`). Tests in `worker/test/mcp.test.ts`
  (vervaldatum schuift na een refresh; KV-sleutel van de client vervalt niet; opruimregel).
- ✅ Claude beantwoordt correct "wat is mijn doelgewicht voor bench volgende sessie?"
  en "ligt mijn cut op schema?".

## Fase 7 — Back-up, productie, oplevering
- Wekelijkse cron (maandag 03:00 UTC): volledige JSON-export (zelfde formaat als de
  fase 5-export, alle tabellen incl. tombstones) naar Workers KV, namespace `BACKUP_KV`.
  Sleutel per versie (bv. `backup:2026-11-23T03:00:00Z`); na het schrijven worden alle
  versies behalve de laatste 8 gewist. GEEN R2 (vraagt een betaalmethode; beslissing
  2026-11-18). Grootte bewaken: KV-waarde max. 25 MiB (ruim voldoende voor 1 gebruiker).
- Restore-script `npm run restore` (lokaal) / `npm run restore:remote` (productie): kiest
  een versie uit `BACKUP_KV` (standaard de nieuwste) en zet ze terug. Daarna geeft een
  onbekende cursor `fullResync: true` en pushen toestellen hun nieuwere rijen opnieuw.
- Restore één keer ECHT getest op een lege D1 (lokaal én remote), met vergelijking van
  het aantal rijen per tabel voor en na.
- PWA installeren op gsm; "Done when"-checklist afwerken.

### Stand fase 7 (2026-12-18, branch `fase-7-backup`, vertrekt van `fase-4-pwa`)
Back-up en restore zijn gebouwd en lokaal echt getest; nog niet in productie.
- **Formaat = exacte kopie van de database**, niet de fase 5-export (die bestaat nog niet en
  is voor de gebruiker bedoeld). Per gesyncte tabel de ruwe D1-rijen (incl. tombstones en
  `server_seq`) plus de cursor (`sync_state.seq`), in één D1-batch (consistente
  momentopname). Code: `worker/src/backup.ts` (cron), `worker/scripts/backup-format.mjs`
  (puur: formaat, controle, opruimen, restore-SQL), `worker/scripts/backup-restore.mjs`.
- **Restore alleen in een lege database** (enkel de seed): geen rijen buiten `exercises` en
  een cursor ≤ die van de back-up, anders weigert het script. De rijen krijgen hun
  ORIGINELE `server_seq` terug en de cursor wordt die van de back-up. Waarom niet via
  `runSync` (nieuwe seq): een toestel dat ná de back-up synchroniseerde, kan dan op een
  cursor staan die de herstelde database "kent", krijgt geen `fullResync` en pusht zijn
  nieuwere rijen nooit opnieuw. Met de originele cursor geldt: toestel achter → gewone
  pull; toestel voor → `fullResync` en alles komt terug (test in `worker/test/backup.test.ts`).
- Bij gelijke `updated_at` wint de back-up (dan is het een seed-rij, ook haar `server_seq`
  wordt een exacte kopie); een seed-rij die in de migraties nieuwer is, blijft staan.
- SQL per statement ≤ 90 000 bytes (D1-limiet 100 000); kolom- en tabelnamen gecontroleerd,
  waarden als JSON-letterlijke in `json_each` (aanhalingstekens getest).
- Na het schrijven: alle `backup:`-sleutels behalve de nieuwste 8 weg; andere sleutels nooit.
  Te groot (> 25 MiB) = fout, niets geschreven en niets gewist. Log: alleen aantallen.
- ✅ Lokaal echt getest (2026-12-18): `wrangler dev --test-scheduled` op de dev-database →
  cron schreef `backup:…` (73 rijen, 23 kB); verse D1 (`migrations apply` in een lege map)
  → restore met `--persist-to` → aantallen én inhoud van alle 9 tabellen identiek aan de
  dev-database, cursor 68 = 68; tweede restore op dezelfde database geweigerd.
- Extra: `npm run backup:file` / `npm run backup:file:remote` maakt dezelfde momentopname
  (zelfde `SNAPSHOT_SQL` als de cron) als bestand in `/backups` (in .gitignore). Productie
  wordt daarbij alleen gelezen. Handig vóór een migratie of deploy. Terugzetten met
  `node worker/scripts/backup-restore.mjs --file <pad>`, en voor een test-D1 in Cloudflare
  `--remote-config <wrangler-config>` (alleen samen met `--file`).
- ✅ Remote echt getest (2026-12-18, akkoord Rube: alles mag zolang het gratis is):
  `npm run backup:file:remote` (productie, cursor 25: 32 oefeningen, 1 sjabloon, 1 dag,
  2 sessies, 20 sets) → tijdelijke D1 `krachttracker-restore-test` (free plan, WEUR,
  migraties 0001–0006) → restore met `--remote-config` → aantallen én inhoud van alle
  9 tabellen identiek aan productie, cursor 25 = 25; tweede restore geweigerd. Daarna is
  de test-D1 verwijderd (alleen `fitnesstracker` blijft). Productie is alleen gelezen.
- Nog: deploy (na de gsm-test van fase 4 en de merge naar main), daarna de eerste echte
  cron in productie afwachten (maandag 03:00 UTC) en controleren dat `backup:…` in
  `BACKUP_KV` staat.
