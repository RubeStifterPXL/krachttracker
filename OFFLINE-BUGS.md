# Offline-bugs op de gsm (fase 4a): stand van zaken

Datum: 2026-11-19. Branch: `fase-4-pwa`. Productie draait versie `12a10079` (ongewijzigd). Correctie: die deploy (10:46 UTC = 11:46 lokaal) is ná de laatste 4a-commit, dus productie BEVAT 4a; de gsm-test liep echt tegen productie, met service worker en echte vliegtuigstand.

## De melding

- Na het uitzetten van de vliegtuigstand bleef de app lang op "Synchroniseren…" staan.
- Tijdens dat wachten gaf een klik op Training of Sjablonen een zwart scherm, en er gebeurde verder niets.
- Sets die in vliegtuigstand gelogd werden, gaven geen zichtbare reactie op "Set klaar" of "Training afronden".
- Na een refresh stond alleen S1 gelogd.
- Met verbinding werkt loggen wel zichtbaar.
- Vraag: "Synchroniseren duurt wel echt lang, is dat normaal?"

## Antwoord op de vraag

**Nee, dat is niet normaal.** Eén sync-ronde hoort binnen een paar honderd ms klaar te zijn. Wat jij zag, past bij een **request dat blijft hangen**:

1. Na het uitzetten van de vliegtuigstand is het mobiele netwerk een tijd "half" verbonden.
2. Een `fetch` naar `/api/sync` of `/api/auth/status` krijgt dan geen antwoord en ook geen fout.
3. Onze code heeft **geen timeout**, dus die ene ronde blijft eindeloos "bezig". Elke nieuwe trigger wacht erachter.

## Wat er al gedaan is

- **Code gelezen en hypotheses opgesteld** (zie hieronder).
- **Reproductie opgezet, nog niet afgerond:**
  - `hang-server.mjs` in de scratchpad: een nepserver op poort 5180 die verbindingen aanneemt maar nooit antwoordt. Dat simuleert een hangend gsm-netwerk.
  - Een lokale build (`web/dist`) en een lokale dev-sessie.
  - De service worker is actief in de browser-pane.
- **Nog niets aan de code veranderd**, niets gecommit en niets gedeployed.

## Vermoedelijke oorzaken (hypotheses)

| # | Symptoom | Vermoedelijke oorzaak | Plek |
|---|---|---|---|
| A | Lang "Synchroniseren…" | `fetch('/api/sync')` zonder timeout. De loop blijft `running`, dus `onResult` wordt nooit aangeroepen. | `web/src/data/sync.ts`, `sync-loop.ts` |
| B | Zwart scherm bij opstart/refresh | `authApi.status()` zonder timeout. App-view `'loading'` = lege `<main>`. | `web/src/App.tsx` |
| C | Zwart scherm bij Training/Sjablonen | `useLive` slikt fouten in (`error: () => {}`) en blijft op `aria-busy` (leeg). Een geblokkeerde of mislukte IndexedDB-query toont dus nooit iets. | `web/src/data/app-data.ts`, `LogScreen.tsx` |
| D | "Set klaar" / "Training afronden" doen niets, sets kwijt | Klik-handlers zijn `void (async () => …)()` **zonder catch**. Faalt `stampNow()` of `saveRows()`, dan zie je niets en wordt er niets opgeslagen. | `web/src/log/LogScreen.tsx`, `TemplateEditor.tsx` |
| E | Als `syncOnce` een exception gooit | De loop roept `onResult` niet aan en plant geen nieuwe poging. De status blijft hangen. | `web/src/data/sync-loop.ts` |

Wat precies faalt bij D (bv. een IndexedDB-transactie die wacht op de hangende sync-transactie), moet de reproductie nog bevestigen.

## Punt 1 — gegevensverlies (hypothese D): onderzocht 2026-11-19

- **Geen transactie over het netwerk.** `syncOnce` doet `fetch` + `res.json()` vóór
  `db.transaction`; daarbinnen alleen Dexie-werk. Geen `Dexie.waitFor`, geen lock.
  `saveRows` wachtte al niet op de sync; `stampNow` leest alleen `meta`.
- **Wat de symptomen wél zeggen:** "Synchroniseren…" verschijnt alleen zolang er in die
  pagina nog NOOIT een sync-ronde eindigde. In vliegtuigstand faalt fetch meteen, dus dan
  hoort "Offline: …" te staan. En "Training afronden" doet `await stampNow()` vóór
  `confirm()`: geen dialoog = de IndexedDB-toegang zelf faalde/hing in die pagina.
- **Sterkste verdachte:** `getDb` onthield een MISLUKTE open (`dbPromise ??= …`). Eén fout
  bij het openen (bv. Chrome-UnknownError bij opstarten) = elke write, query en sync-ronde
  faalt stil tot herladen. Precies het beeld: niets opgeslagen, geen melding, eeuwig
  "Synchroniseren…", zwart scherm (useLive), na herladen weer normaal.
- **Gefixt:** `web/src/data/local-app.ts` (kern zonder DOM): mislukte open wordt opnieuw
  geprobeerd, sync na een write is fire-and-forget en kan nooit gooien. Tests in
  `web/test/local-app.test.ts`: sync hangt (fetch én body) → write < 100 ms en na herladen
  in Dexie; eenmalig mislukte open; door de browser gesloten verbinding; gooiende sync.
  Bewust gebroken (saveRows wacht op sync / mislukte open onthouden) → tests falen.
- **Niet bewezen:** wélke fout de open op de gsm gaf. Dat tonen pas de zichtbare fouten
  (stap 4) en de Console via chrome://inspect bij de volgende gsm-test.

## Punt 4 (deels) — lokale opslagfouten zichtbaar: gedaan 2026-11-19

- Elke mislukte database-open, lokale write of lees-query (useLive) → `console.error` met
  de foutnaam + blijvende melding bovenaan ELK scherm ("Opslagfout op dit toestel"), met
  foutnaam, boodschap en tijd. Staat ook in localStorage (`kt_local_errors`), dus
  overleeft herladen; weg alleen via "Wegklikken". Geen extra tik in het normale pad.
- Code: `web/src/data/local-errors.ts`, melden in `local-app.ts` (één keer per fout),
  koppeling in `app-data.ts`, banner in `App.tsx`.
- Tests: local-app (open → "open"/UnknownError, write → "write"/DatabaseClosedError),
  local-errors (naam, Console, na herladen, zonder localStorage), app-data (koppeling).
  Bewust gebroken op 3 plekken → telkens een test rood.
- Rest van punt 4 (catch + melding per klik-handler, fout-toestand i.p.v. leeg scherm in
  useLive) en punten 2, 3, 5–7 wachten tot na de gsm-test (beslissing Rube).

## Terugrollen naar 3b (nagegaan, niets teruggerold)

- 3b heeft geen Dexie en geen service worker; 4a gebruikt alleen ooit `db.version(1)`.
  Terugrollen geeft dus GEEN VersionError (3b opent IndexedDB niet).
- Wel: niet-gesynchroniseerde sets blijven onaangeroerd in IndexedDB staan tot 4a terug is,
  en de 4a-service-worker kan de gecachte 4a-app blijven tonen tot de browser /sw.js opnieuw
  controleert.

## Wat er nog moet gebeuren

Elke stap test-first, bewust breken om te bewijzen dat de test faalt, en daarna een commit.

1. **Reproductie afmaken**
   1. Stop de preview-server en start `hang-server.mjs`.
   2. Herlaad in de pane; de SW levert de shell.
   3. Klik Training en Sjablonen, log een set en rond de training af.
   4. Noteer de console- en netwerkfouten.
   5. Doe hetzelfde met een gestopte server (echt offline).
2. **Timeout op netwerkverzoeken.** Een `AbortController` van ±10 s in `syncOnce` en in `authApi.status()`. Een timeout telt als "offline", met de gewone backoff. Test: een fetch die nooit antwoordt, moet na de timeout `offline` geven.
3. **Sync-loop robuust.** Een exception in `syncOnce` geeft toch `onResult` (status "fout/offline") en een nieuwe poging. Test in `sync-loop.test.ts`.
4. **Fouten zichtbaar in de UI.**
   - Elke async klik-handler krijgt een catch die een melding toont ("Niet opgeslagen: …"), nooit stil.
   - `useLive` krijgt een fout-toestand in plaats van een eeuwig leeg scherm.
5. **Geen zwart scherm bij opstart.**
   - De laadview toont tekst ("Laden…").
   - Hangt de auth-status, dan na de timeout door naar de offline-modus met lokale data.
6. **Directe feedback bij "Set klaar".** De set verschijnt als ✓ zodra de lokale write lukt, los van de sync.
7. **Status "Synchroniseren…" eerlijk maken.** Toon "Offline, X wijzigingen wachten" in plaats van eindeloos "Synchroniseren…".
8. **Opnieuw verifiëren** met de hang-server en een gestopte server. Daarna `npm run check`.
9. **Docs bijwerken.** CLAUDE.md (beslissing timeout + zichtbare fouten) en BOUWPLAN.md (status 4a).
10. **Deploy, alleen na jouw bevestiging.** Eerst `npm run deploy:dry-run`, dan na jouw akkoord `npm run deploy`.
11. **Jouw gsm-test opnieuw:**
    1. Log in vliegtuigstand.
    2. Zet de vliegtuigstand uit.
    3. Controleer: synct binnen enkele seconden, alle sets staan er.
12. **Pas daarna:** merge `fase-4-pwa` naar main, push, en verder met 4b.

## Opruimen achteraf

- De preview-server (`web-preview`) stoppen als die nog draait, en `hang-server.mjs` stoppen.
- De lokale dev-sessie verwijderen: `node worker/scripts/dev-session.mjs --remove`.
- `web/dist` bevat nu een **lokale** build. `npm run deploy` bouwt zelf opnieuw voor productie, dus dat is veilig.
