import { env, exports } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { generateEnrollCode, hashEnrollCode, sha256Hex } from '../src/auth/crypto';
import { appConfig, hostAllowed } from '../src/config';
import * as cli from '../scripts/enroll-code.mjs';
import { SoftAuthenticator } from './authenticator';
import { ORIGIN, rawCall, SESSION_COOKIE_HEADER } from './helpers';

/**
 * Eén toestel (browser): onthoudt cookies zoals een browser en stuurt de Origin van de app.
 */
class Device {
  readonly cookies = new Map<string, string>();
  /** Alle Set-Cookie-headers die dit toestel ontving, letterlijk. */
  readonly setCookieLog: string[] = [];

  constructor(readonly ip = '203.0.113.1') {}

  async fetch(
    path: string,
    init: RequestInit & { origin?: string | null } = {},
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.cookies.size > 0) {
      headers.set('Cookie', [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '));
    }
    const origin = init.origin === undefined ? ORIGIN : init.origin;
    if (origin !== null) headers.set('Origin', origin);
    headers.set('CF-Connecting-IP', this.ip);

    const res = await rawCall(path, { ...init, headers });
    for (const line of res.headers.getSetCookie()) {
      this.setCookieLog.push(line);
      const [pair = ''] = line.split(';');
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      if (/Max-Age=0\b/.test(line) || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return res;
  }

  post(path: string, body: unknown = {}, init: { origin?: string | null } = {}) {
    return this.fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      ...init,
    });
  }

  async status() {
    return (await (await this.fetch('/api/auth/status')).json()) as {
      authenticated: boolean;
      setupNeeded: boolean;
      registrationOpen: boolean;
      canRegister: boolean;
      passkeyCount?: number;
    };
  }

  /** Volledige registratie met een (software-)passkey. Geeft het eindantwoord terug. */
  async register(authenticator: SoftAuthenticator, name?: string): Promise<Response> {
    const optionsRes = await this.post('/api/auth/register/options');
    if (optionsRes.status !== 200) return optionsRes;
    const options = (await optionsRes.json()) as { challenge: string; rp: { id: string } };
    return this.post('/api/auth/register/verify', {
      response: await authenticator.register(options, ORIGIN),
      name,
    });
  }

  async login(authenticator: SoftAuthenticator): Promise<Response> {
    const optionsRes = await this.post('/api/auth/login/options');
    if (optionsRes.status !== 200) return optionsRes;
    const options = (await optionsRes.json()) as { challenge: string; rpId: string };
    return this.post('/api/auth/login/verify', {
      response: await authenticator.authenticate(options, ORIGIN),
    });
  }
}

/** Wat `npm run reopen-registration` doet: code maken, ALLEEN de hash bewaren, registratie open. */
async function cliReopen(ttlMs = 15 * 60 * 1000): Promise<string> {
  const code = generateEnrollCode();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO enroll_codes (code_hash, source, created_at, expires_at) VALUES (?1, 'cli', ?2, ?3)`,
    ).bind(
      await hashEnrollCode(code),
      new Date().toISOString(),
      new Date(Date.now() + ttlMs).toISOString(),
    ),
    env.DB.prepare('UPDATE auth_state SET registration_open = 1, enroll_failures = 0 WHERE id = 1'),
  ]);
  return code;
}

/** Eerste setup: code → passkey → ingelogd toestel. */
async function setupFirstDevice(name = 'gsm') {
  const device = new Device();
  const passkey = await SoftAuthenticator.create();
  await device.post('/api/auth/enroll/redeem', { code: await cliReopen() });
  const res = await device.register(passkey, name);
  expect(res.status).toBe(200);
  return { device, passkey };
}

// Deze tests beginnen zonder passkeys en zonder sessie (de algemene setup maakt er één).
beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM auth_sessions'),
    env.DB.prepare('DELETE FROM passkeys'),
  ]);
});

describe('CLI-script en Worker gebruiken dezelfde code-hash', () => {
  it('een code uit het script wordt door de Worker herkend, en omgekeerd', async () => {
    const fromCli = cli.generateEnrollCode();
    expect(await hashEnrollCode(fromCli)).toBe(await cli.hashEnrollCode(fromCli));
    const fromWorker = generateEnrollCode();
    expect(await cli.hashEnrollCode(fromWorker.toLowerCase())).toBe(
      await hashEnrollCode(fromWorker),
    );
    expect(fromCli).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){4}$/);
  });
});

describe('zonder sessie', () => {
  it('data-endpoints geven 401; health en status zijn publiek', async () => {
    const anon = new Device();
    for (const path of ['/api/exercises', '/api/volume', '/api/bodyweight', '/api/auth/passkeys']) {
      const res = await anon.fetch(path);
      expect(res.status, path).toBe(401);
      expect(await res.json()).toMatchObject({ error: 'unauthorized' });
    }
    expect((await anon.post('/api/sync', { since: 0, changes: {} })).status).toBe(401);
    expect((await anon.fetch('/api/health')).status).toBe(200);
    expect(await anon.status()).toEqual({
      authenticated: false,
      setupNeeded: true,
      registrationOpen: true,
      canRegister: false,
    });
  });

  it('een verzonnen of oude cookie geeft geen toegang', async () => {
    const res = await rawCall('/api/exercises', { headers: { Cookie: SESSION_COOKIE_HEADER } });
    expect(res.status).toBe(401); // de testsessie is in beforeEach gewist
    const forged = await rawCall('/api/exercises', {
      headers: { Cookie: '__Host-kt_session=verzonnen' },
    });
    expect(forged.status).toBe(401);
  });

  it('registreren zonder code of sessie kan niet, ook al staat de registratie open', async () => {
    const anon = new Device();
    const res = await anon.post('/api/auth/register/options');
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'enrollment_required' });
    expect((await anon.post('/api/auth/register/verify', { response: {} })).status).toBe(403);
  });
});

describe('eerste setup met een eenmalige code', () => {
  it('code → passkey → ingelogd, met een veilige sessiecookie van 1 jaar', async () => {
    const device = new Device();
    const passkey = await SoftAuthenticator.create();
    const code = await cliReopen();

    const redeem = await device.post('/api/auth/enroll/redeem', { code });
    expect(redeem.status).toBe(200);
    expect((await device.status()).canRegister).toBe(true);

    const res = await device.register(passkey, 'gsm');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, passkey: { name: 'gsm' }, passkeyCount: 1 });

    const sessionCookie = device.setCookieLog.find((l) => l.startsWith('__Host-kt_session='));
    expect(sessionCookie).toMatch(
      /; Path=\/; Max-Age=31536000; HttpOnly; Secure; SameSite=Strict$/,
    );
    expect(sessionCookie).not.toMatch(/Domain=/i);
    expect(device.cookies.has('__Host-kt_enroll')).toBe(false); // grant is opgeruimd

    expect(await device.status()).toEqual({
      authenticated: true,
      setupNeeded: false,
      registrationOpen: true,
      canRegister: true,
      passkeyCount: 1,
    });
    expect((await device.fetch('/api/exercises')).status).toBe(200);
  });

  it('de code staat alleen gehasht in de database, en het sessietoken ook', async () => {
    const { device } = await setupFirstDevice();
    const code = await cliReopen();
    const token = device.cookies.get('__Host-kt_session') as string;

    const dump = JSON.stringify(
      await Promise.all(
        ['enroll_codes', 'enroll_grants', 'auth_sessions', 'auth_state'].map(
          async (t) => (await env.DB.prepare(`SELECT * FROM ${t}`).all()).results,
        ),
      ),
    );
    expect(dump).not.toContain(code);
    expect(dump).not.toContain(code.replace(/-/g, ''));
    expect(dump).not.toContain(token);
    expect(dump).toContain(await hashEnrollCode(code));
    expect(dump).toContain(await sha256Hex(token));
  });

  it('een code werkt precies één keer', async () => {
    const code = await cliReopen();
    const first = new Device();
    expect((await first.post('/api/auth/enroll/redeem', { code })).status).toBe(200);

    const second = new Device('203.0.113.2');
    const res = await second.post('/api/auth/enroll/redeem', { code });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'code_invalid' });
    expect((await second.status()).canRegister).toBe(false);
  });

  it('de ingewisselde code geeft recht op precies één passkey', async () => {
    const device = new Device();
    await device.post('/api/auth/enroll/redeem', { code: await cliReopen() });
    const grant = device.cookies.get('__Host-kt_enroll') as string;
    expect((await device.register(await SoftAuthenticator.create())).status).toBe(200);

    // Een aanvaller die de grant-cookie kopieerde, kan er geen tweede passkey mee maken.
    const thief = new Device('203.0.113.9');
    thief.cookies.set('__Host-kt_enroll', grant);
    expect((await thief.post('/api/auth/register/options')).status).toBe(403);
  });

  it('twee gelijktijdige registraties met dezelfde code: precies één lukt', async () => {
    const device = new Device();
    await device.post('/api/auth/enroll/redeem', { code: await cliReopen() });
    const grantCookie = new Map(device.cookies);

    // Twee tabbladen met dezelfde grant halen elk hun opties op vóór er één afrondt.
    const tabs = await Promise.all(
      [0, 1].map(async () => {
        const tab = new Device();
        grantCookie.forEach((v, k) => tab.cookies.set(k, v));
        const options = (await (await tab.post('/api/auth/register/options')).json()) as {
          challenge: string;
          rp: { id: string };
        };
        const passkey = await SoftAuthenticator.create();
        return { tab, response: await passkey.register(options, ORIGIN) };
      }),
    );
    const results = await Promise.all(
      tabs.map(({ tab, response }) => tab.post('/api/auth/register/verify', { response })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM passkeys').first<{ n: number }>();
    expect(count?.n).toBe(1);
  });

  it('getypte code: kleine letters, spaties en O/0-verwarring worden aanvaard', async () => {
    const code = await cliReopen();
    const typed = ` ${code.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o')} `;
    expect((await new Device().post('/api/auth/enroll/redeem', { code: typed })).status).toBe(200);
  });

  it('een verlopen of foute code wordt geweigerd', async () => {
    const device = new Device();
    const expired = await cliReopen(-1000);
    expect((await device.post('/api/auth/enroll/redeem', { code: expired })).status).toBe(403);
    expect(
      (await device.post('/api/auth/enroll/redeem', { code: generateEnrollCode() })).status,
    ).toBe(403);
    expect((await device.post('/api/auth/enroll/redeem', {})).status).toBe(400);
  });

  it('een passkey zonder gebruikersverificatie wordt geweigerd', async () => {
    const device = new Device();
    await device.post('/api/auth/enroll/redeem', { code: await cliReopen() });
    const weak = await SoftAuthenticator.create({ userVerification: false });
    const res = await device.register(weak);
    expect(res.status).toBe(400);
    expect((await device.status()).authenticated).toBe(false);
  });

  it('een registratie-antwoord voor een andere site (origin) wordt geweigerd', async () => {
    const device = new Device();
    await device.post('/api/auth/enroll/redeem', { code: await cliReopen() });
    const options = (await (await device.post('/api/auth/register/options')).json()) as {
      challenge: string;
      rp: { id: string };
    };
    const passkey = await SoftAuthenticator.create();
    const res = await device.post('/api/auth/register/verify', {
      response: await passkey.register(options, 'https://kwaadaardig.example'),
    });
    expect(res.status).toBe(400);
  });
});

describe('tweede toestel en registratie sluiten', () => {
  it('ingelogd toestel maakt een code; het tweede toestel registreert daarmee zijn passkey', async () => {
    const { device: phone } = await setupFirstDevice('gsm');

    const codeRes = await phone.post('/api/auth/enroll/code');
    expect(codeRes.status).toBe(200);
    const { code } = (await codeRes.json()) as { code: string };
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){4}$/);

    const laptop = new Device('203.0.113.2');
    const laptopKey = await SoftAuthenticator.create();
    expect((await laptop.post('/api/auth/enroll/redeem', { code })).status).toBe(200);
    expect((await laptop.register(laptopKey, 'laptop')).status).toBe(200);

    const list = (await (await laptop.fetch('/api/auth/passkeys')).json()) as {
      passkeys: { name: string; current: boolean }[];
    };
    expect(list.passkeys.map((p) => [p.name, p.current])).toEqual([
      ['gsm', false],
      ['laptop', true],
    ]);
  });

  it('een ingelogd toestel kan zelf een extra passkey toevoegen, maar niet twee keer dezelfde', async () => {
    const { device, passkey } = await setupFirstDevice();
    expect((await device.register(await SoftAuthenticator.create(), 'security key')).status).toBe(
      200,
    );
    expect((await device.status()).passkeyCount).toBe(2);
    expect((await device.register(passkey)).status).toBe(409);
  });

  it('sluiten vraagt minstens 2 passkeys (of een bewuste force)', async () => {
    const { device } = await setupFirstDevice();
    const res = await device.post('/api/auth/registration/close');
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'needs_two_passkeys', passkeyCount: 1 });
    expect((await device.status()).registrationOpen).toBe(true);

    expect((await device.post('/api/auth/registration/close', { force: true })).status).toBe(200);
    expect((await device.status()).registrationOpen).toBe(false);
  });

  it('gesloten = niemand kan nog een passkey toevoegen, ook niet ingelogd of met een oude code', async () => {
    const { device } = await setupFirstDevice();
    await device.register(await SoftAuthenticator.create(), 'laptop');
    const { code: pending } = (await (await device.post('/api/auth/enroll/code')).json()) as {
      code: string;
    };

    expect((await device.post('/api/auth/registration/close')).status).toBe(200);

    expect((await device.post('/api/auth/register/options')).status).toBe(403);
    expect((await device.post('/api/auth/enroll/code')).status).toBe(403);
    expect(
      (await new Device('203.0.113.3').post('/api/auth/enroll/redeem', { code: pending })).status,
    ).toBe(403);
    // Inloggen en de data blijven gewoon werken.
    expect((await device.fetch('/api/exercises')).status).toBe(200);
  });

  it('een geldige code is waardeloos zolang de registratie gesloten is', async () => {
    const { device } = await setupFirstDevice();
    await device.post('/api/auth/registration/close', { force: true });
    // Code rechtstreeks in de database, zonder de registratie te openen.
    const code = generateEnrollCode();
    await env.DB.prepare(
      "INSERT INTO enroll_codes (code_hash, source, created_at, expires_at) VALUES (?1, 'device', ?2, ?3)",
    )
      .bind(
        await hashEnrollCode(code),
        new Date().toISOString(),
        new Date(Date.now() + 60_000).toISOString(),
      )
      .run();
    const res = await new Device('203.0.113.6').post('/api/auth/enroll/redeem', { code });
    expect(res.status).toBe(403);
  });

  it('noodpad: reopen-registration heropent één keer, daarna opnieuw sluiten', async () => {
    const { device } = await setupFirstDevice();
    await device.register(await SoftAuthenticator.create(), 'laptop');
    await device.post('/api/auth/registration/close');

    // Beide toestellen kwijt: nieuwe code via de CLI.
    const code = await cliReopen();
    const rescue = new Device('203.0.113.4');
    const rescueKey = await SoftAuthenticator.create();
    expect((await rescue.post('/api/auth/enroll/redeem', { code })).status).toBe(200);
    expect((await rescue.register(rescueKey, 'nieuwe gsm')).status).toBe(200);
    expect((await rescue.status()).passkeyCount).toBe(3);

    // Dezelfde code nog eens gebruiken lukt niet.
    expect((await new Device('203.0.113.5').post('/api/auth/enroll/redeem', { code })).status).toBe(
      403,
    );
    expect((await rescue.post('/api/auth/registration/close')).status).toBe(200);
  });
});

describe('inloggen en uitloggen', () => {
  it('inloggen met de passkey op een nieuw toestel (browser zonder cookies)', async () => {
    const { passkey } = await setupFirstDevice();
    const fresh = new Device('203.0.113.7');
    const res = await fresh.login(passkey);
    expect(res.status).toBe(200);
    expect(fresh.setCookieLog.at(-1)).toMatch(
      /^__Host-kt_session=.+; HttpOnly; Secure; SameSite=Strict$/,
    );
    expect((await fresh.fetch('/api/exercises')).status).toBe(200);

    const row = await env.DB.prepare('SELECT counter, last_used_at FROM passkeys WHERE id = ?1')
      .bind(passkey.id)
      .first<{ counter: number; last_used_at: string }>();
    expect(row?.counter).toBe(1);
    expect(row?.last_used_at).not.toBeNull();
  });

  it('een andere sleutel met dezelfde credential-id komt er niet in', async () => {
    const { passkey } = await setupFirstDevice();
    const impostor = await SoftAuthenticator.create();
    Object.defineProperty(impostor, 'credentialId', { value: passkey.credentialId });

    const res = await new Device('203.0.113.8').login(impostor);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: 'login_failed',
      message: 'Inloggen is niet gelukt.',
    });
  });

  it('een onbekende passkey komt er niet in, met dezelfde foutmelding', async () => {
    await setupFirstDevice();
    const res = await new Device('203.0.113.8').login(await SoftAuthenticator.create());
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: 'login_failed' });
  });

  it('een challenge is eenmalig: een afgeluisterd antwoord opnieuw sturen werkt niet', async () => {
    const { passkey } = await setupFirstDevice();
    const device = new Device('203.0.113.8');
    const options = (await (await device.post('/api/auth/login/options')).json()) as {
      challenge: string;
      rpId: string;
    };
    const response = await passkey.authenticate(options, ORIGIN);
    expect((await device.post('/api/auth/login/verify', { response })).status).toBe(200);

    const replay = await new Device('203.0.113.9').post('/api/auth/login/verify', { response });
    expect(replay.status).toBe(401);
  });

  it('een challenge is eenmalig, ook voor een nieuw, geldig ondertekend antwoord', async () => {
    const { passkey } = await setupFirstDevice();
    const device = new Device('203.0.113.8');
    const options = (await (await device.post('/api/auth/login/options')).json()) as {
      challenge: string;
      rpId: string;
    };
    const first = await passkey.authenticate(options, ORIGIN); // teller 1
    const second = await passkey.authenticate(options, ORIGIN); // teller 2, zelfde challenge
    expect((await device.post('/api/auth/login/verify', { response: first })).status).toBe(200);
    expect((await device.post('/api/auth/login/verify', { response: second })).status).toBe(401);
  });

  it('een verlopen challenge werkt niet', async () => {
    const { passkey } = await setupFirstDevice();
    const device = new Device('203.0.113.8');
    const options = (await (await device.post('/api/auth/login/options')).json()) as {
      challenge: string;
      rpId: string;
    };
    await env.DB.prepare(
      `UPDATE auth_challenges SET expires_at = '2020-01-01T00:00:00.000Z'`,
    ).run();
    const res = await device.post('/api/auth/login/verify', {
      response: await passkey.authenticate(options, ORIGIN),
    });
    expect(res.status).toBe(401);
  });

  it('een teller die terugloopt (gekloonde passkey) wordt geweigerd', async () => {
    const { passkey } = await setupFirstDevice();
    expect((await new Device('203.0.113.8').login(passkey)).status).toBe(200); // teller 1
    expect((await new Device('203.0.113.8').login(passkey)).status).toBe(200); // teller 2
    passkey.counter = 0; // kloon met een oude teller
    expect((await new Device('203.0.113.8').login(passkey)).status).toBe(401);
  });

  it('uitloggen maakt de sessie ongeldig, ook voor wie de cookie kopieerde', async () => {
    const { device } = await setupFirstDevice();
    const stolen = device.cookies.get('__Host-kt_session') as string;

    expect((await device.post('/api/auth/logout')).status).toBe(200);
    expect(device.cookies.has('__Host-kt_session')).toBe(false);
    expect((await device.fetch('/api/exercises')).status).toBe(401);

    const res = await rawCall('/api/exercises', {
      headers: { Cookie: `__Host-kt_session=${stolen}` },
    });
    expect(res.status).toBe(401);
  });

  it('een verlopen sessie geeft 401', async () => {
    const { device } = await setupFirstDevice();
    await env.DB.prepare(`UPDATE auth_sessions SET expires_at = '2020-01-01T00:00:00.000Z'`).run();
    expect((await device.fetch('/api/exercises')).status).toBe(401);
  });

  it('een gebruikte sessie schuift op (blijft ingelogd), hooguit één keer per dag', async () => {
    const { device } = await setupFirstDevice();
    const before = device.setCookieLog.length;
    await device.fetch('/api/exercises');
    expect(device.setCookieLog.length).toBe(before); // net aangemaakt: geen nieuwe cookie

    // Tien maanden later: nog 2 maanden geldig, laatste verlenging lang geleden.
    const soon = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare(
      `UPDATE auth_sessions SET refreshed_at = '2026-01-01T00:00:00.000Z', expires_at = ?1`,
    )
      .bind(soon)
      .run();
    await device.fetch('/api/exercises');
    expect(device.setCookieLog.at(-1)).toMatch(
      /^__Host-kt_session=.+Max-Age=31536000; HttpOnly; Secure; SameSite=Strict$/,
    );
    const row = await env.DB.prepare('SELECT expires_at FROM auth_sessions').first<{
      expires_at: string;
    }>();
    expect(Date.parse(row?.expires_at ?? '')).toBeGreaterThan(
      Date.now() + 360 * 24 * 60 * 60 * 1000,
    );
  });
});

describe('passkeys beheren', () => {
  it('de laatste passkey kan niet weg; een verwijderde passkey verliest haar sessies', async () => {
    const { device: phone } = await setupFirstDevice('gsm');
    const list1 = (await (await phone.fetch('/api/auth/passkeys')).json()) as {
      passkeys: { id: string }[];
    };
    const phoneKeyId = list1.passkeys[0]?.id as string;
    expect(
      (await phone.fetch(`/api/auth/passkeys/${phoneKeyId}`, { method: 'DELETE' })).status,
    ).toBe(409);

    const { code } = (await (await phone.post('/api/auth/enroll/code')).json()) as { code: string };
    const laptop = new Device('203.0.113.2');
    await laptop.post('/api/auth/enroll/redeem', { code });
    await laptop.register(await SoftAuthenticator.create(), 'laptop');

    // De laptop verwijdert de passkey van de (verloren) gsm.
    expect(
      (await laptop.fetch(`/api/auth/passkeys/${phoneKeyId}`, { method: 'DELETE' })).status,
    ).toBe(200);
    expect((await phone.fetch('/api/exercises')).status).toBe(401);
    expect((await laptop.fetch('/api/exercises')).status).toBe(200);
    expect(
      (await laptop.fetch('/api/auth/passkeys/bestaat-niet', { method: 'DELETE' })).status,
    ).toBe(409);
  });
});

describe('CSRF: Origin-controle op alle muterende endpoints', () => {
  const MUTATING: [string, string][] = [
    ['POST', '/api/sync'],
    ['POST', '/api/batch/calculate'],
    ['POST', '/api/auth/logout'],
    ['POST', '/api/auth/login/options'],
    ['POST', '/api/auth/login/verify'],
    ['POST', '/api/auth/enroll/redeem'],
    ['POST', '/api/auth/enroll/cancel'],
    ['POST', '/api/auth/enroll/code'],
    ['POST', '/api/auth/register/options'],
    ['POST', '/api/auth/register/verify'],
    ['POST', '/api/auth/registration/close'],
    ['DELETE', '/api/auth/passkeys/x'],
    ['PUT', '/api/exercises/x'],
    ['PATCH', '/api/exercises/x'],
  ];

  it.each(MUTATING)(
    '%s %s zonder of met vreemde Origin → 403, ook met een geldige sessie',
    async (method, path) => {
      const { device } = await setupFirstDevice();
      for (const origin of [null, 'https://kwaadaardig.example', 'http://localhost:9999', 'null']) {
        const res = await device.fetch(path, { method, body: '{}', origin });
        expect(res.status, `${origin}`).toBe(403);
        expect(await res.json()).toMatchObject({ error: 'bad_origin' });
      }
    },
  );

  it('een geweigerd verzoek heeft niets veranderd', async () => {
    const { device } = await setupFirstDevice();
    await device.post('/api/auth/logout', {}, { origin: 'https://kwaadaardig.example' });
    expect((await device.fetch('/api/exercises')).status).toBe(200); // nog ingelogd
  });

  it('met de juiste Origin werkt het; GET heeft geen Origin nodig', async () => {
    const { device } = await setupFirstDevice();
    expect((await device.post('/api/sync', { since: 0, changes: {} })).status).toBe(200);
    expect((await device.fetch('/api/exercises', { origin: null })).status).toBe(200);
  });
});

describe('rate-limit', () => {
  it('login: na 20 pogingen in 5 minuten 429 met Retry-After, per IP', async () => {
    await setupFirstDevice();
    const attacker = new Device('198.51.100.1');
    for (let i = 0; i < 20; i++) {
      expect((await attacker.post('/api/auth/login/options')).status).toBe(200);
    }
    const blocked = await attacker.post('/api/auth/login/options');
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({ error: 'rate_limited' });
    const retryAfter = Number(blocked.headers.get('Retry-After'));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(300);
    // verify telt in dezelfde emmer.
    expect((await attacker.post('/api/auth/login/verify', { response: {} })).status).toBe(429);

    // Een ander IP (jij) kan gewoon inloggen.
    expect((await new Device('203.0.113.50').post('/api/auth/login/options')).status).toBe(200);
  });

  it('code inwisselen: na 5 pogingen per IP 429, ook met de juiste code', async () => {
    const code = await cliReopen();
    const attacker = new Device('198.51.100.2');
    // 4 foute codes + 1 leeg verzoek = 5 pogingen, maar pas 4 missers (onder de lockout).
    for (let i = 0; i < 4; i++) {
      expect(
        (await attacker.post('/api/auth/enroll/redeem', { code: generateEnrollCode() })).status,
      ).toBe(403);
    }
    expect((await attacker.post('/api/auth/enroll/redeem', {})).status).toBe(400);
    const blocked = await attacker.post('/api/auth/enroll/redeem', { code });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('Retry-After'))).toBeLessThanOrEqual(900);

    // De code is niet verbruikt door de geblokkeerde poging.
    expect(
      (await new Device('203.0.113.51').post('/api/auth/enroll/redeem', { code })).status,
    ).toBe(200);
  });

  it('code inwisselen: ook over alle IP-adressen samen begrensd (30 per 15 minuten)', async () => {
    for (let i = 0; i < 30; i++) {
      const res = await new Device(`198.51.100.${i + 10}`).post('/api/auth/enroll/redeem', {
        code: generateEnrollCode(),
      });
      expect(res.status).toBe(403);
    }
    const res = await new Device('198.51.100.200').post('/api/auth/enroll/redeem', {
      code: generateEnrollCode(),
    });
    expect(res.status).toBe(429);
  });

  it('de tellers staan in D1, niet in het geheugen van de Worker', async () => {
    await new Device('198.51.100.77').post('/api/auth/login/options', {});
    const row = await env.DB.prepare(
      `SELECT count FROM rate_limits WHERE key = 'login:198.51.100.77'`,
    ).first<{ count: number }>();
    expect(row?.count).toBe(1);
  });
});

describe('code: ongeldig na 5 foute pogingen in totaal', () => {
  const wrongFrom = (ip: string) =>
    new Device(ip).post('/api/auth/enroll/redeem', { code: generateEnrollCode() });

  it('5 missers over 5 verschillende IP-adressen → ook de juiste code werkt niet meer', async () => {
    const code = await cliReopen();
    for (let i = 0; i < 5; i++) expect((await wrongFrom(`192.0.2.${i + 1}`)).status).toBe(403);
    const res = await new Device('203.0.113.60').post('/api/auth/enroll/redeem', { code });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'code_invalid' });
  });

  it('4 missers: de juiste code werkt nog', async () => {
    const code = await cliReopen();
    for (let i = 0; i < 4; i++) expect((await wrongFrom(`192.0.2.${i + 1}`)).status).toBe(403);
    expect(
      (await new Device('203.0.113.61').post('/api/auth/enroll/redeem', { code })).status,
    ).toBe(200);
  });

  it('een nieuwe code na de lockout begint met een schone teller', async () => {
    await cliReopen();
    for (let i = 0; i < 5; i++) await wrongFrom(`192.0.2.${i + 1}`);
    for (let i = 0; i < 3; i++) await wrongFrom(`192.0.2.${i + 20}`); // missers vóór de nieuwe code
    const fresh = await cliReopen();
    for (let i = 0; i < 4; i++) await wrongFrom(`192.0.2.${i + 40}`);
    expect(
      (await new Device('203.0.113.62').post('/api/auth/enroll/redeem', { code: fresh })).status,
    ).toBe(200);
  });

  it('ook een code van een ingelogd toestel (tweede toestel) valt onder de lockout', async () => {
    const { device } = await setupFirstDevice();
    const { code } = (await (await device.post('/api/auth/enroll/code', {})).json()) as {
      code: string;
    };
    for (let i = 0; i < 5; i++) await wrongFrom(`192.0.2.${i + 1}`);
    expect(
      (await new Device('203.0.113.63').post('/api/auth/enroll/redeem', { code })).status,
    ).toBe(403);
  });
});

describe('RP-ID en origin komen uit config, niet uit het verzoek', () => {
  // Loopback, maar NIET de origin uit config (http://localhost): config moet winnen.
  const OTHER = 'http://127.0.0.1';
  const viaOtherHost = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set('Origin', OTHER);
    return exports.default.fetch(`${OTHER}${path}`, { ...init, headers });
  };

  const cookieOf = (device: Device) => [...device.cookies].map(([k, v]) => `${k}=${v}`).join('; ');

  it('een andere loopback-host met zijn eigen Origin wordt geweigerd (CSRF volgt APP_ORIGIN)', async () => {
    const { device } = await setupFirstDevice();
    const res = await viaOtherHost('/api/sync', {
      method: 'POST',
      body: '{}',
      headers: { Cookie: cookieOf(device) },
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'bad_origin' });
  });

  it('WebAuthn-opties gebruiken RP_ID uit config, ook via een andere loopback-host', async () => {
    const { device } = await setupFirstDevice();
    const res = await exports.default.fetch(`${OTHER}/api/auth/register/options`, {
      method: 'POST',
      headers: { Cookie: cookieOf(device), Origin: ORIGIN },
      body: '{}',
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { rp: { id: string } }).rp.id).toBe('localhost');
  });

  it('ontbrekende of inconsistente config → fout bij het opstarten (fail closed)', () => {
    expect(() => appConfig({})).toThrow(/APP_ORIGIN/);
    expect(() => appConfig({ APP_ORIGIN: 'http://localhost:5180' })).toThrow(/RP_ID/);
    expect(() =>
      appConfig({ APP_ORIGIN: 'https://fit.example.com', RP_ID: 'ander.example' }),
    ).toThrow(/RP_ID/);
    expect(appConfig({ APP_ORIGIN: 'https://fit.example.com/', RP_ID: 'example.com' })).toEqual({
      origin: 'https://fit.example.com',
      rpID: 'example.com',
    });
  });
});

describe('unieke cookienamen (cookies op localhost gelden voor alle poorten)', () => {
  it('sessiecookie heet __Host-kt_session; de oude naam __Host-session geeft geen toegang', async () => {
    const { device } = await setupFirstDevice();
    expect(device.setCookieLog.some((l) => l.startsWith('__Host-kt_session='))).toBe(true);
    expect(device.setCookieLog.some((l) => l.startsWith('__Host-session='))).toBe(false);

    const token = device.cookies.get('__Host-kt_session') as string;
    const viaOld = await rawCall('/api/exercises', {
      headers: { Cookie: `__Host-session=${token}` },
    });
    expect(viaOld.status).toBe(401);
    const viaNew = await rawCall('/api/exercises', {
      headers: { Cookie: `__Host-kt_session=${token}` },
    });
    expect(viaNew.status).toBe(200);
  });

  it('de registratie-grant heet __Host-kt_enroll', async () => {
    const device = new Device();
    await device.post('/api/auth/enroll/redeem', { code: await cliReopen() });
    expect(device.setCookieLog.some((l) => l.startsWith('__Host-kt_enroll='))).toBe(true);
  });
});

describe('fail closed: lokale config maar een niet-lokale host', () => {
  it('hostAllowed: lokale config aanvaardt alleen loopback-hosts', () => {
    const local = { APP_ORIGIN: 'http://localhost:5180', RP_ID: 'localhost' };
    expect(hostAllowed(local, 'http://localhost:5180/api/health')).toBe(true);
    expect(hostAllowed(local, 'http://127.0.0.1/api/health')).toBe(true);
    expect(hostAllowed(local, 'http://[::1]:5180/')).toBe(true);
    expect(hostAllowed(local, 'https://krachttracker.rubestifter.workers.dev/api/health')).toBe(
      false,
    );
    expect(hostAllowed(local, 'https://fitnesstracker-lokaal.rubestifter.workers.dev/')).toBe(
      false,
    );
    expect(hostAllowed(local, 'https://localhost.kwaadaardig.example/')).toBe(false);
  });

  it('productieconfig: de productiehost is toegestaan', () => {
    const prod = {
      APP_ORIGIN: 'https://krachttracker.rubestifter.workers.dev',
      RP_ID: 'krachttracker.rubestifter.workers.dev',
    };
    expect(hostAllowed(prod, 'https://krachttracker.rubestifter.workers.dev/api/health')).toBe(
      true,
    );
  });

  it.each(['/api/health', '/api/auth/status', '/mcp', '/oauth/register', '/authorize', '/'])(
    'lokale config op *.workers.dev: %s wordt geweigerd (421), nergens een antwoord van de app',
    async (path) => {
      const res = await exports.default.fetch(
        `https://krachttracker.rubestifter.workers.dev${path}`,
        {
          method: path === '/oauth/register' ? 'POST' : 'GET',
          headers: { Cookie: SESSION_COOKIE_HEADER, 'content-type': 'application/json' },
          ...(path === '/oauth/register' ? { body: '{}' } : {}),
        },
      );
      expect(res.status).toBe(421);
      expect(await res.json()).toMatchObject({ error: 'host_mismatch' });
    },
  );
});

describe('ingewisselde code annuleren (terug naar inloggen)', () => {
  it('annuleren wist de enroll-cookie en de grant: daarna geen registratie meer met die grant', async () => {
    const device = new Device();
    await device.post('/api/auth/enroll/redeem', { code: await cliReopen() });
    expect((await device.status()).canRegister).toBe(true);
    const grantCookie = device.cookies.get('__Host-kt_enroll') as string;

    const res = await device.post('/api/auth/enroll/cancel', {});
    expect(res.status).toBe(200);
    expect(device.setCookieLog.at(-1)).toMatch(/^__Host-kt_enroll=; .*Max-Age=0/);
    expect(device.cookies.has('__Host-kt_enroll')).toBe(false);
    expect((await device.status()).canRegister).toBe(false);

    // Ook wie de oude cookie bewaarde, kan er niets meer mee.
    const replay = await rawCall('/api/auth/register/options', {
      method: 'POST',
      headers: { Cookie: `__Host-kt_enroll=${grantCookie}`, Origin: ORIGIN },
      body: '{}',
    });
    expect(replay.status).toBe(403);
  });

  it('annuleren zonder grant is onschadelijk (200) en vraagt geen sessie', async () => {
    const res = await new Device().post('/api/auth/enroll/cancel', {});
    expect(res.status).toBe(200);
  });
});
