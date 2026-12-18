# CLAUDE.md — Persoonlijke Krachttracker + Claude-connector

## Goal
Een persoonlijke PWA (alleen voor Rube) om krachttraining te loggen met automatische
gewichtssuggesties per set (double progression), plus lichaamsgewicht met fase-labels,
omtrekmetingen en een supplement-batchcalculator. Inclusief een remote MCP-server zodat
Claude (claude.ai / Claude-app) de data kan lezen en schrijven.

## Context
- 1 gebruiker. Traint 4x/week kracht, 1–2 sets per oefening, meestal tot volledig falen.
- Traint een oefening vrijwel nooit meerdere keren per week.
- Focus op vorige reps leidde tot form breakdown → logscherm toont bewust geen vorige reps.
- Lopen loopt via Strava → NIET in deze app.
- Voeding → NIET in deze app (eet dagelijks hetzelfde).
- Foto's blijven lokaal op de gsm → NIET in deze app.
- Gebruik vooral op gsm in de gym, vaak slecht bereik (kelderzaal).

## Decisions already made
### Stack (alles gratis plan)
- Frontend: PWA (React + Vite + TypeScript), te installeren op beginscherm, dark mode standaard.
- Hosting: Cloudflare Pages (frontend) + Cloudflare Workers (API + MCP-server).
- Database: Cloudflare D1 (SQLite). Back-up: wekelijkse cron-export (JSON) naar Workers KV
  (BACKUP_KV, laatste 8 versies). GEEN R2 (zie Back-up 2026-11-18).
- Offline-first: logs eerst in IndexedDB (bv. Dexie), sync-queue naar API zodra er verbinding is.
- Auth app: passkey (WebAuthn), sessie 1 jaar geldig. Maar 1 account, registratie daarna dicht.
- Auth MCP: OAuth (bv. @cloudflare/workers-oauth-provider), redirect URI
  https://claude.ai/api/mcp/auth_callback. Geen authless endpoint.

### Kracht — structuur
- Oefeningenbibliotheek + eigen oefeningen. Per oefening:
  * increment_kg (bv. 1 / 1,25 / 2 / 2,5 / 5)
  * primaire + secundaire spiergroepen
  * aantal sets (1 of 2, uitbreidbaar)
  * rep-range: standaard 1 range voor alle sets (bv. 6–10), OPTIONEEL per set een eigen
    range (bv. S1 6–8, S2 8–12). Toggle in de UI: "zelfde range voor alle sets" aan/uit.
- Trainingsschema's als sjabloon (bv. 4-daagse split) = lijst van oefeningen per dag.
- Progressie wordt bijgehouden PER OEFENING (globaal, ongeacht in welk sjabloon ze staat)
  en PER SETNUMMER.
- Set loggen: gewicht (kg), reps, RIR (OPTIONEEL, mag leeg), notitie per set.
- Snelle +/- knoppen voor gewicht (stap = increment_kg van die oefening) en reps (stap 1).
- GEEN rusttimer, GEEN deload-detectie, GEEN 1RM-schatting.

### Kracht — progressieregels (per oefening, per setnummer, geteld in SESSIES, niet weken)
- Elke set heeft een eigen doelgewicht en gebruikt de rep-range die voor dat setnummer geldt
  (eigen range indien ingesteld, anders de standaardrange van de oefening).
- reps > rep_max → volgend doel = gewicht + increment_kg.
- rep_min ≤ reps ≤ rep_max → zelfde gewicht.
- Verlagen: als in de laatste 3 sessies OP HET HUIDIGE DOELGEWICHT minstens 2 keer
  reps < rep_min → volgend doel = gewicht − increment_kg.
- Teller missers reset bij: elke gewichtswijziging (omhoog of omlaag) EN bij een wijziging
  van de rep-range van die set.
- Een gewijzigde rep-range geldt vanaf de volgende sessie.
- GEEN cap tussen sets: doel set 2 mag hoger worden dan doel set 1.
- Een overgeslagen sessie telt niet mee (alleen gelogde sessies).
- Logscherm toont ALLEEN "doelgewicht · rep_min–rep_max" per set (bv. "S1 32 kg · 6–10").
  Vorige reps NIET op het logscherm; wel zichtbaar in de historie van de oefening
  (gewichten + reps van voorbije sessies).

### Kracht — statistieken
- PR's per exact aantal reps per oefening (zwaarste gewicht bij 1, 2, ... reps).
- Volume per spiergroep per week = aantal harde sets (primaire spiergroep 1, secundaire 0,5).

### Lichaam
- Dagelijks gewicht (kg) met 7-daags voortschrijdend gemiddelde + grafiek.
- Fase-labels: bulk/cut met startdatum (+ optioneel doelgewicht), zichtbaar als gekleurde
  zones in de gewichtsgrafiek. Gewichtsverandering per week sinds start fase berekend.
- Omtrekmetingen (taille, borst, armen, ... uitbreidbaar) + grafiek.

### Supplement-batchcalculator
- Formule = lijst ingrediënten met gram per portie. Portiegewicht = SOM van ingrediënten.
- Input: gewenst (ongeveer) totaalgewicht van de mengeling in gram (bv. 300 g).
- Berekening: porties = ROUND(totaal_g / portie_g) (afronden naar dichtstbijzijnde geheel getal,
  minimum 1). Geen volume/dichtheid nodig.
- Output: aantal porties, werkelijk totaalgewicht, gram per ingrediënt
  (1 decimaal, voor 0,1 g-weegschaal).
- Formules opslaan en hergebruiken.
- Testgeval: 10 / 3,2 / 2,5 / 1,8 g per portie, doel 300 g
  → portie 17,5 g, 300 / 17,5 = 17,14 → 17 porties, totaal 297,5 g;
    citrulline malaat 170,0 g, beta-alanine 54,4 g, taurine 42,5 g, tyrosine 30,6 g.

### MCP-server (tools)
- get_workouts(van, tot), get_exercise_history(oefening), get_next_targets(sjabloon-dag)
- log_workout / log_set, create_or_update_template
- create_exercise / update_exercise (incl. rep-range per oefening of per set, increment)
- get_bodyweight(van, tot) incl. 7-daags gemiddelde, log_bodyweight
- get_measurements, log_measurement
- get_phases, set_phase(bulk|cut, startdatum, doelgewicht?)
- get_weekly_volume(week), get_prs(oefening)
- calculate_batch(formule, totaal_g)

### Overig
- Export van alle data als CSV en JSON.
- Eenheden: kg en gram; decimaal met komma in de UI.

## Constraints
- €0 hosting (Cloudflare free tier). Geen betaalde API's, geen Claude API-calls vanuit de app.
- Alles in TypeScript. Eén repo (monorepo: /web, /worker).
- Progressielogica en batchcalculator als pure functies in een aparte module
  (testbaar, gedeeld door web + worker).
- Mobiel eerst: grote knoppen, met één duim te bedienen.
- Geen gevoelige data in logs. Secrets via wrangler secrets.

## Where
- Lokale projectmap (nieuw), deploy via Wrangler naar Cloudflare.

## Done when
- PWA geïnstalleerd op gsm, 1x ingelogd met passkey, blijft ingelogd.
- Workout volledig offline te loggen; synct automatisch bij verbinding.
- Unit tests progressie slagen, minstens:
  * Range 6–10, stap 2: S1 30×11 / S2 30×8 → doelen 32 / 30.
  * Daarna 32×8 / 30×10 → 32 / 30. Daarna 32×9 / 30×11 → 32 / 32.
  * 32×5, 32×6, 32×5 → doel 30. En 32×5, 32×5 → doel 30.
  * Teller reset na gewichtswijziging.
  * Teller reset na wijziging rep-range; nieuwe range pas actief vanaf volgende sessie.
  * Aparte range per set: S1 6–8, S2 8–12; S1 30×9 / S2 30×11 → doelen 32 / 30.
  * Geen cap: S2 mag een hoger doel krijgen dan S1.
  * Zelfde oefening in twee sjablonen → gedeelde progressie.
- PR's per reps en volume per spiergroep correct (unit tests).
- Batchcalculator haalt het testgeval hierboven (inclusief ROUND naar 17).
- Fase-zones zichtbaar in gewichtsgrafiek; gewichtsverandering/week per fase klopt.
- Connector toegevoegd in claude.ai via Customize > Connectors, OAuth werkt, en Claude kan
  "wat is mijn doelgewicht voor bench volgende sessie?" en "ligt mijn cut op schema?"
  correct beantwoorden.
- Wekelijkse back-up naar KV (BACKUP_KV) draait (cron) en een restore is één keer echt getest.
## Aanvullende beslissingen (2026-11-14)
- Afwijkend gewicht: progressie rekent met het ECHT gelogde gewicht; elke gewichtswijziging
  reset de misser-teller.
- Hosting: één Cloudflare Worker met static assets (GEEN Pages). PWA, API, MCP en cookie op
  dezelfde origin.
- Volume-week: ISO-week ma–zo, berekend in Europe/Brussels (niet UTC).
- Een oefening mag max. 1x per sessie voorkomen (v1); validatie in /core én API.
- Progressie (doelgewicht, misser-teller, actieve range) is een PURE functie over de
  sethistorie; geen opgeslagen afgeleide toestand in D1. Elke gelogde set bewaart een
  snapshot van de rep-range die toen gold. Resultaat onafhankelijk van sync-volgorde en
  dubbele sync (dedup op client-UUID).
- Passkeys: liefst 2 registreren. Herstelpad: script/wrangler-secret dat registratie
  één keer opnieuw opent.
- MCP-spike (OAuth + 1 dummy-tool, getest in claude.ai) vóór de PWA-fase.
- Bouwvolgorde: zie BOUWPLAN.md.
- Passkeys: meerdere passkeys per account ondersteund; registreer er minstens 2
  (gsm + laptop) vóór de registratie sluit. reopen-registration blijft enkel als noodpad.
- De eenmalige herstelcode wordt alleen GEHASHT opgeslagen (bv. SHA-256) en nooit gelogd.
- Package manager: npm workspaces (pnpm is niet geïnstalleerd).
- Opwarmsets: elke set heeft een vlag is_warmup. Opwarmsets worden bewaard en in de
  historie getoond (vóór de werksets), maar tellen NIET mee voor progressie, PR's of
  weekvolume. Een sessie met alleen opwarmsets telt niet als sessie voor progressie.
  Opwarmsets hebben een eigen nummering (W1, W2, …) naast de werksets (S1, S2, …).
- Sync & opslag: enige harde sleutel in D1 = client-UUID. GEEN UNIQUE-constraint op
  (sessie, oefening, is_warmup, setnummer); slot-conflicten lost de canonieke historie in
  /core op (nieuwste updated_at wint). Elke gesyncte rij heeft updated_at (client) en
  deleted_at (tombstone). Sync = upsert per UUID, last-write-wins op updated_at; een oudere
  write overschrijft nooit een nieuwere, ook geen tombstone. /core negeert rijen met
  deleted_at bij progressie, PR's en volume.
- Geweigerde rijen: /api/sync antwoordt per geweigerde rij met {id, reason}, waarbij
  reason = "validation" of "clock".
  * "clock" (updated_at te ver in de toekomst): de client corrigeert updated_at en synct
    de rij opnieuw.
  * "validation": de rij gaat naar een ZICHTBARE foutenlijst in de app; ze verdwijnt nooit
    stil uit de wachtrij en wordt nooit stil weggegooid.
- Onbekende cursor (bv. na een restore naar een oudere database): de server antwoordt met
  fullResync: true. De client pusht daarop ALLE lokale rijen opnieuw (last-write-wins maakt
  dat veilig: nieuwere serverrijen blijven staan) en neemt de volledige pull over.
- Seed-oefeningen hebben vaste UUID's; opnieuw seeden maakt geen duplicaten, overschrijft
  geen eigen aanpassingen en brengt een verwijderde oefening niet terug.
- Client-sync (2026-11-18): de afhandeling van een sync-antwoord is een pure functie
  `planAfterSync` in /core (core/src/sync-client.ts). /api/sync geeft `serverTime` mee;
  "clock"-rijen gaan gecorrigeerd opnieuw in de wachtrij (zie Klokverschil). "validation"-rijen gaan naar de foutenlijst en blijven daar tot
  de gebruiker ze zelf wegklikt. Bij fullResync gaan alle lokale rijen opnieuw in de
  wachtrij, behalve die in de foutenlijst.
- Klokverschil (2026-11-18): de client bewaart clockOffset = serverTime − lokale tijd,
  bijgewerkt na elke sync, en stempelt elke nieuwe updatedAt/deletedAt met
  `syncedNow(lokale tijd, clockOffset)`. Zo wordt een toestel dat voorloopt na de
  eerste sync niet meer geweigerd. De correctie per "clock"-rij blijft als vangnet: die
  rij krijgt min(oorspronkelijke tijd + offset, serverTime), dus nooit een latere tijd dan
  nodig. LWW-afweging: met altijd serverTime zou een oude offline bewerking een nieuwere
  bewerking op een ander toestel kunnen overschrijven. Met de echte tijd beslist LWW op
  het werkelijke moment. Het plafond serverTime voorkomt dat een rij in de toekomst
  terechtkomt en later elke bewerking blokkeert.
- Codes (2026-11-18): 25 tekens (5×5, alfabet van 32 tekens, 125 bits). Na 5 foute
  pogingen in totaal (alle IP's samen) vervallen alle openstaande codes, dus ook de
  herstelcode; elke nieuwe code zet de teller terug op 0 (kolom auth_state.enroll_failures).
  Rate-limit-tellers staan in D1 (tabel rate_limits), niet in het geheugen van de Worker.
- Registratie (2026-11-18, akkoord Rube): een passkey registreren vereist ALTIJD een
  ingelogde sessie of een eenmalige code, ook bij de allereerste setup. Er is geen open
  venster waarin een anonieme bezoeker een passkey kan registreren. Codes komen van
  reopen-registration (eerste setup + noodpad) of van een ingelogd toestel.
- RP-ID en origin (2026-11-18) komen uit config (wrangler vars APP_ORIGIN en RP_ID, zie
  worker/src/config.ts), nooit uit het verzoek. Ontbrekende of inconsistente config =
  weigeren (fail closed).
- Isolatie lokaal (2026-11-18): de krachttracker draait op zijn EIGEN poort en cookienamen
  en raakt geen andere localhost-projecten (bv. het schoolproject op 5173).
  * Vite-devserver: http://localhost:5180 met strictPort (nooit 5173, nooit een andere
    poort). Worker-debugger 9239, losse `wrangler dev` 8797. APP_ORIGIN volgt mee;
    web/test/ports.test.ts bewaakt dat alle plekken overeenkomen.
  * Cookies: __Host-kt_session en __Host-kt_enroll. Cookies op localhost gelden voor
    alle poorten, dus nooit generieke namen.
  * Service worker (fase 4): alleen eigen scope; een nieuwe versie vervangt de oude altijd.
  * Een passkey is gebonden aan RP-ID localhost (niet aan de poort) en blijft geldig.
- Productie-URL (2026-11-18): <naam>.<subdomein>.workers.dev, geen eigen domein.
  RP-ID = die hostnaam. Een passkey is gebonden aan de RP-ID: RP-ID wijzigen (bv. later
  een eigen domein of een andere workers.dev-naam) = ALLE passkeys opnieuw registreren
  (via reopen-registration --remote).
- MCP alleen lezend (2026-11-18): in de spike en in v1 heeft de MCP-server ALLEEN
  leestools (historie, PR's, volume, gewicht, doelen). Geen schrijf- of delete-tools; de
  MCP-handler heeft geen toegang tot het schrijfpad (runSync). Een test bewijst dat een
  schrijfpoging via MCP onmogelijk is. Schrijftools (log_set, log_bodyweight, ...) pas na
  een expliciete nieuwe beslissing.
- Connector-toegang (2026-12-18, beslissing Rube): SCHUIVEND, 30 dagen na het laatste
  gebruik (refreshTokenIdleTTL). Clients van claude.ai vervallen niet vanzelf; de wekelijkse
  cron wist registraties ouder dan 90 dagen zonder levende toegang.
- MCP-leestools (2026-12-18): de lijst uit "MCP-server (tools)" zonder de schrijftools,
  plus list_exercises en list_templates om namen te vinden. calculate_batch rekent alleen
  (slaat niets op). get_next_targets aanvaardt een oefening OF een sjabloondag. Alle
  leeslogica staat in worker/src/reads.ts, gedeeld met de REST-API: app en Claude geven
  per definitie hetzelfde antwoord.
- OAuth- en /mcp-routes vallen buiten de Origin-middleware (verkeer tussen servers); een
  MCP-request zonder geldig OAuth-token = 401.
- Lokaal testen van MCP met de MCP Inspector of een testclient; claude.ai pas na deploy.
- Back-up (2026-11-18, beslissing Rube): GEEN R2 (vraagt een betaalmethode; de app moet
  gegarandeerd gratis blijven, zonder kaart). Wekelijkse cron schrijft een volledige
  JSON-export naar Workers KV (aparte namespace BACKUP_KV) en bewaart de laatste 8 versies.
  Plus een restore-script dat één keer echt getest wordt. (KV gratis: 1 GB opslag,
  1000 writes/dag, max. 25 MiB per waarde.)
- Back-upformaat en restore (2026-12-18): een back-up is een EXACTE kopie van de gesyncte
  tabellen (ruwe rijen incl. tombstones en server_seq) + de cursor. Restore
  (`npm run restore` / `npm run restore:remote`) alleen in een LEGE database (enkel seed,
  cursor ≤ die van de back-up); rijen krijgen hun originele server_seq en de cursor wordt
  die van de back-up. Zo krijgt elk toestel dat ná de back-up synchroniseerde fullResync.
  Extra kopie als bestand: `npm run backup:file` / `npm run backup:file:remote` (naar
  /backups, nooit in git). Details in BOUWPLAN (fase 7).
- Kosten (2026-12-18, Rube): Claude mag alles doen zolang het GRATIS blijft (ook iets
  aanmaken in Cloudflare op het free plan, bv. een tijdelijke test-D1, en weer opruimen).
  Wel: fase 4 pas mergen/deployen na de gsm-test (afspraak blijft).
- Repo (2026-12-18): github.com/RubeStifterPXL/krachttracker is PUBLIEK. Claude mag vrij
  pushen (akkoord Rube); zie "Kosten" hierboven voor Cloudflare. Nooit
  secrets, productie-codes of persoonlijke data committen.
- Productie (2026-11-18): https://krachttracker.rubestifter.workers.dev
  (APP_ORIGIN = die URL, RP_ID = krachttracker.rubestifter.workers.dev).
- Tooling: alleen wrangler. Geen Cloudflare-MCP, geen andere CLI's of extra plugins.
- Noodpad OAuth: `npm run revoke-oauth` (lokaal) / `npm run revoke-oauth:remote`
  trekt ALLE OAuth-grants en -tokens in, tot de UI in fase 6 er is.
- Deploy (2026-11-18): ALLEEN via `npm run deploy` (scripts/deploy.mjs: check, open
  migraties = stop, productiebuild, configcontrole, `wrangler deploy --env production`,
  healthcheck). NOOIT `wrangler deploy` zonder `--env production`. Het top-level blok van
  wrangler.jsonc bevat alleen lokale placeholders (Worker fitnesstracker-lokaal); echte
  D1/KV-ID's staan uitsluitend in env.production (bewaakt door
  web/test/deploy-config.test.ts). Remote scripts (migraties, reopen-registration,
  revoke-oauth) gaan altijd via `--env production`. Een lokale config die op een
  niet-lokale host antwoordt, weigert alles met 421 (config.ts hostAllowed).
- PowerShell (2026-11-19): Windows PowerShell 5.1 slikt `--` in. Een `--remote` achter
  `npm run <script> --` komt dan bij npm terecht in plaats van bij het script: het script
  draait LOKAAL, en een dry-run wordt een ECHTE deploy. Nooit extra vlaggen via `--`; altijd
  de vaste scripts: `npm run reopen-registration:remote`, `npm run revoke-oauth:remote`,
  `npm run deploy:dry-run` (bewaakt door web/test/deploy-config.test.ts).
- Taal (2026-11-19, beslissing Rube): OEFENINGNAMEN ZIJN ENGELS, materiaal consequent tussen
  haakjes ("Bench press (barbell)", "Row (cable)"); de UI en de spiergroepen blijven
  NEDERLANDS. Migratie 0005 hernoemt de seed (UUID's blijven, alleen onaangeraakte
  seed-rijen). Alle eerdere namen (NL en EN) en NL-zoektermen zijn aliassen in
  core/src/exercise-search.ts: "bankdrukken" en "roeien" geven 3 kandidaten, "kniebuigen",
  "lattrekken", "optrekken" en "kuitheffen" één oefening.
- Sets en rep-range (2026-11-19, akkoord Rube): aantal sets en rep-range horen bij de
  OEFENING en gelden dus in ALLE sjablonen waarin ze staat (progressie is globaal per
  oefening). Een sjabloondag bevat alleen de volgorde van oefeningen. De editor toont dat
  expliciet bij elke wijziging. Een zware en lichte variant = een eigen oefening (4b).
- Stapgrootte (2026-11-19): het bestaande veld incrementKg (increment_kg) IS de stapgrootte,
  zowel voor de progressie (verhogen/verlagen) als voor de +/–-knoppen; geen apart veld.
  Validatie: > 0, max. 2 decimalen. Seed-standaard (migratie 0006): "(dumbbells)" = 2 kg,
  al de rest 2,5 kg; eigen aanpassingen winnen. Aanpasbaar in de editor bij Sets/range.
- Lokale writes (2026-11-19, HARDE REGEL): een lokale write wacht NOOIT op het netwerk of
  op een lopende sync. saveRows/stampNow raken alleen IndexedDB; de sync wordt na de write
  enkel aangezet (fire-and-forget, nooit awaited, nooit gooiend). Een mislukte open van de
  database wordt niet onthouden (volgende aanroep probeert opnieuw); een door de browser
  gesloten verbinding heropent vanzelf. Bewaakt door web/test/local-app.test.ts (sync hangt
  eindeloos → "Set klaar" < 100 ms opgeslagen en na herladen in Dexie).
- Gsm-tests (2026-11-19, bindend): elke keer dat Claude Rube vraagt iets op de gsm te
  testen, geeft Claude EERST deze instructie (met per test de volgorde van de stappen en
  waarop te letten in Console/Network), zodat de echte fouten zichtbaar zijn i.p.v. gokken:
  1. Android: Instellingen → Over de telefoon → 7x tikken op Buildnummer → Ontwikkelaars-
     opties → USB-foutopsporing aan.
  2. Gsm met USB aan de laptop, "USB-foutopsporing toestaan" bevestigen.
  3. Laptop, Chrome: chrome://inspect → gsm → bij de krachttracker op "inspect".
  4. DevTools: tab Console en Network open tijdens de test.
  5. Na de test: foutmeldingen (Console) en mislukte requests (Network) plakken.
  Vliegtuigstand blokkeert het netwerk, niet USB: DevTools blijft werken tijdens een
  offline-test. Lokaal testen op de gsm (beslissing Rube 2026-11-19): de GEBOUWDE app
  (`npm run build` + `npm run preview -w web`, met service worker; nooit `npm run dev`) via
  chrome://inspect port-forwarding 5180 → localhost:5180; sync gaat dan naar de lokale
  Worker + lokale D1 (/.wrangler/state), nooit naar productie. Offline = DevTools "Offline"
  (port-forwarding loopt over USB, dus vliegtuigstand helpt daar NIET). DevTools-offline
  vervalt als de app sluit: voor "sluiten en heropenen" de lokale server stoppen.
  Pas na een geslaagde lokale test: merge naar main, dan deploy vanaf main.
