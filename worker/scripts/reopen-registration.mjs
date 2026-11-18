// Eerste setup én noodpad: maakt één eenmalige code waarmee je een passkey kunt registreren
// zonder ingelogd te zijn, en zet de registratie open.
//
//   npm run reopen-registration              → lokale dev-database
//   npm run reopen-registration -- --remote  → productie (Cloudflare D1)
//
// In de database komt ALLEEN de SHA-256-hash van de code. De code zelf verschijnt één keer
// in deze terminal en wordt nergens bewaard of gelogd.
import { executeSql, isRemote } from './d1.mjs';
import { generateEnrollCode, hashEnrollCode } from './enroll-code.mjs';

const TTL_MINUTES = 15;

const code = generateEnrollCode();
const hash = await hashEnrollCode(code);
const now = new Date();
const expires = new Date(now.getTime() + TTL_MINUTES * 60 * 1000);

executeSql(
  [
    // Een vorige, ongebruikte CLI-code vervalt: er is altijd hoogstens één noodcode.
    `DELETE FROM enroll_codes WHERE source = 'cli' AND consumed_at IS NULL;`,
    `INSERT INTO enroll_codes (code_hash, source, created_at, expires_at)
     VALUES ('${hash}', 'cli', '${now.toISOString()}', '${expires.toISOString()}');`,
    `UPDATE auth_state SET registration_open = 1, enroll_failures = 0 WHERE id = 1;`,
  ].join('\n'),
  { remote: isRemote },
);

console.warn(`
Registratie staat open op de ${isRemote ? 'PRODUCTIE-database' : 'lokale dev-database'}.

  Eenmalige code:  ${code}

  • Geldig tot ${expires.toLocaleTimeString('nl-BE')} (${TTL_MINUTES} minuten), voor precies één passkey.
  • Open de app, vul de code in bij "Code gebruiken" en maak je passkey aan.
  • Na 5 foute pogingen (van wie dan ook) vervalt de code: draai dit script dan opnieuw.
  • Registreer daarna je tweede toestel (Account → "Ander toestel toevoegen")
    en sluit de registratie weer (Account → "Registratie sluiten").
`);
