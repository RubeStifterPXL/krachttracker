// ALLEEN VOOR LOKALE ONTWIKKELING: zet een testsessie in de lokale dev-database, zodat
// API-tests (Postman) kunnen draaien zonder passkey-ceremonie. Werkt nooit op productie:
// het script weigert --remote en gebruikt alleen de lokale D1 in /.wrangler/state.
//
//   npm run dev:session            → maakt een sessie en schrijft het token naar /.dev-session
//   npm run dev:session -- --remove → verwijdert de testsessie en de nep-passkey weer
//
// De sessie hangt aan een nep-passkey ('dev-passkey') waarmee je niet kunt inloggen.
import { rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { executeSql, isRemote } from './d1.mjs';
import { sha256Hex } from './enroll-code.mjs';

if (isRemote) {
  console.error('dev-session werkt alleen lokaal en weigert --remote.');
  process.exit(1);
}

const tokenFile = fileURLToPath(new URL('../../.dev-session', import.meta.url));
const PASSKEY = 'dev-passkey';

if (process.argv.includes('--remove')) {
  executeSql(
    `DELETE FROM auth_sessions WHERE passkey_id = '${PASSKEY}';
     DELETE FROM passkeys WHERE id = '${PASSKEY}';`,
    { remote: false },
  );
  rmSync(tokenFile, { force: true });
  console.warn('Testsessie en nep-passkey verwijderd.');
  process.exit(0);
}

const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
const now = new Date().toISOString();
const expires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

executeSql(
  `INSERT OR IGNORE INTO passkeys (id, public_key, counter, name, created_at)
   VALUES ('${PASSKEY}', 'niet-echt', 0, 'dev-testsessie (geen echte passkey)', '${now}');
   DELETE FROM auth_sessions WHERE passkey_id = '${PASSKEY}';
   INSERT INTO auth_sessions (token_hash, passkey_id, created_at, refreshed_at, expires_at)
   VALUES ('${await sha256Hex(token)}', '${PASSKEY}', '${now}', '${now}', '${expires}');`,
  { remote: false },
);

// Het token staat alleen in dit (door git genegeerde) bestand, niet in de terminal.
writeFileSync(tokenFile, `${token}\n`);
console.warn('Lokale testsessie aangemaakt (24 uur geldig). Token staat in .dev-session.');
