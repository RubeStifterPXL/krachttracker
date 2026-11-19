import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { Hono } from 'hono';
import { badRequest, readJson, type App, type Ctx } from '../app';
import { appConfig } from '../config';
import {
  fromBase64Url,
  generateEnrollCode,
  hashEnrollCode,
  sha256Hex,
  toBase64Url,
} from './crypto';
import { clientIp, hitRateLimit, LIMITS, type RateLimitRule } from './ratelimit';
import {
  clearCookie,
  createEnrollGrant,
  createSession,
  deleteSession,
  ENROLL_COOKIE,
  getEnrollGrant,
  readCookie,
  SESSION_COOKIE,
} from './session';

const RP_NAME = 'Krachttracker';
/** Eén account: een vaste gebruiker. */
const USER_ID = new Uint8Array(new TextEncoder().encode('krachttracker-owner'));
const USER_NAME = 'krachttracker';

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const ENROLL_CODE_TTL_MS = 15 * 60 * 1000;
const MIN_PASSKEYS_TO_CLOSE = 2;

const iso = (ms: number) => new Date(ms).toISOString();

/** rpID en origin volgen uit de URL waarop de app draait (localhost of het productiedomein). */
/** RP-ID en origin uit config (wrangler vars), nooit uit het verzoek. */
function relyingParty(c: Ctx) {
  return appConfig(c.env);
}

async function registrationOpen(db: D1Database): Promise<boolean> {
  const row = await db.prepare('SELECT registration_open FROM auth_state WHERE id = 1').first<{
    registration_open: number;
  }>();
  return row?.registration_open === 1;
}

async function passkeyCount(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM passkeys').first<{ n: number }>();
  return row?.n ?? 0;
}

async function saveChallenge(
  db: D1Database,
  challenge: string,
  kind: 'register' | 'login',
  nowMs: number,
) {
  await db.batch([
    db.prepare('DELETE FROM auth_challenges WHERE expires_at <= ?1').bind(iso(nowMs)),
    db
      .prepare('INSERT INTO auth_challenges (challenge, kind, expires_at) VALUES (?1, ?2, ?3)')
      .bind(challenge, kind, iso(nowMs + CHALLENGE_TTL_MS)),
  ]);
}

/** Haalt de challenge uit het antwoord en verbruikt ze (eenmalig). null = onbekend/verlopen. */
async function consumeChallenge(
  db: D1Database,
  clientDataJSON: unknown,
  kind: 'register' | 'login',
  nowMs: number,
): Promise<string | null> {
  if (typeof clientDataJSON !== 'string') return null;
  let challenge: unknown;
  try {
    challenge = JSON.parse(new TextDecoder().decode(fromBase64Url(clientDataJSON))).challenge;
  } catch {
    return null;
  }
  if (typeof challenge !== 'string') return null;
  const row = await db
    .prepare(
      'DELETE FROM auth_challenges WHERE challenge = ?1 AND kind = ?2 AND expires_at > ?3 RETURNING challenge',
    )
    .bind(challenge, kind, iso(nowMs))
    .first();
  return row ? challenge : null;
}

/** Telt een poging; geeft een 429-antwoord terug als de limiet overschreden is. */
async function limited(c: Ctx, rules: readonly [RateLimitRule, string][], nowMs: number) {
  for (const [rule, subject] of rules) {
    const result = await hitRateLimit(c.env.DB, rule, subject, nowMs);
    if (!result.allowed) {
      c.header('Retry-After', String(result.retryAfterSeconds));
      return c.json(
        { error: 'rate_limited', message: 'Te veel pogingen. Probeer het later opnieuw.' },
        429,
      );
    }
  }
  return null;
}

const loginFailed = (c: Ctx) =>
  c.json({ error: 'login_failed', message: 'Inloggen is niet gelukt.' }, 401);

const forbidden = (c: Ctx, error: string, message: string) => c.json({ error, message }, 403);

export const auth = new Hono<App>();

// ── Status ────────────────────────────────────────────────────────────────────

auth.get('/status', async (c) => {
  const now = Date.now();
  const session = c.get('session');
  const [open, count, grant] = await Promise.all([
    registrationOpen(c.env.DB),
    passkeyCount(c.env.DB),
    getEnrollGrant(c.env.DB, c.req.raw, now),
  ]);
  return c.json({
    authenticated: session !== null,
    /** Nog geen enkele passkey: eerste setup met een code uit `npm run reopen-registration`. */
    setupNeeded: count === 0,
    registrationOpen: open,
    /** Mag dit toestel nu een passkey registreren? */
    canRegister: open && (session !== null || grant !== null),
    ...(session ? { passkeyCount: count } : {}),
  });
});

// ── Eenmalige codes ───────────────────────────────────────────────────────────

/** Wisselt een code in voor het recht op precies één registratie op dit toestel. */
auth.post('/enroll/redeem', async (c) => {
  const now = Date.now();
  const blocked = await limited(
    c,
    [
      [LIMITS.enroll, clientIp(c.req.raw)],
      [LIMITS.enrollGlobal, 'all'],
    ],
    now,
  );
  if (blocked) return blocked;

  const body = (await readJson(c)) as { code?: unknown } | undefined;
  if (typeof body?.code !== 'string' || body.code.length > 100)
    return badRequest(c, 'Geef een code.');

  // Eén atomair statement: een code kan maar één keer verbruikt worden.
  const consumed = await c.env.DB.prepare(
    `UPDATE enroll_codes SET consumed_at = ?2
     WHERE code_hash = ?1 AND consumed_at IS NULL AND expires_at > ?2
       AND (SELECT registration_open FROM auth_state WHERE id = 1) = 1
     RETURNING code_hash`,
  )
    .bind(await hashEnrollCode(body.code), iso(now))
    .first();
  if (!consumed) {
    await countEnrollFailure(c.env.DB);
    return forbidden(c, 'code_invalid', 'Deze code is ongeldig, al gebruikt of verlopen.');
  }

  c.header('Set-Cookie', await createEnrollGrant(c.env.DB, now));
  return c.json({ ok: true });
});

/**
 * Ingewisselde code annuleren: terug naar inloggen (bv. als dit toestel al een gesyncte
 * passkey heeft). De grant wordt onbruikbaar gemaakt en de enroll-cookie gewist.
 * Geen sessie nodig; zonder grant is dit een no-op.
 */
auth.post('/enroll/cancel', async (c) => {
  const token = readCookie(c.req.raw, ENROLL_COOKIE);
  if (token) {
    await c.env.DB.prepare(
      'UPDATE enroll_grants SET used_at = ?2 WHERE token_hash = ?1 AND used_at IS NULL',
    )
      .bind(await sha256Hex(token), iso(Date.now()))
      .run();
  }
  c.header('Set-Cookie', clearCookie(ENROLL_COOKIE));
  return c.json({ ok: true });
});

/** Na zoveel foute codes in totaal (alle IP's samen) vervallen alle openstaande codes. */
export const MAX_ENROLL_FAILURES = 5;

/**
 * Telt een foute code. Bij de 5e misser vervallen alle openstaande codes en gaat de teller
 * naar 0. Eén atomaire batch, dus ook gelijktijdige pogingen tellen correct.
 */
async function countEnrollFailure(db: D1Database) {
  await db.batch([
    db.prepare('UPDATE auth_state SET enroll_failures = enroll_failures + 1 WHERE id = 1'),
    db
      .prepare(
        `DELETE FROM enroll_codes WHERE consumed_at IS NULL
         AND (SELECT enroll_failures FROM auth_state WHERE id = 1) >= ?1`,
      )
      .bind(MAX_ENROLL_FAILURES),
    db
      .prepare('UPDATE auth_state SET enroll_failures = 0 WHERE id = 1 AND enroll_failures >= ?1')
      .bind(MAX_ENROLL_FAILURES),
  ]);
}

/** Ingelogd toestel maakt een code voor een tweede toestel. De code wordt één keer getoond. */
auth.post('/enroll/code', async (c) => {
  const now = Date.now();
  if (!(await registrationOpen(c.env.DB))) {
    return forbidden(c, 'registration_closed', 'De registratie is gesloten.');
  }
  const code = generateEnrollCode();
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM enroll_codes WHERE expires_at <= ?1').bind(iso(now)),
    // Nieuwe code = schone teller voor foute pogingen.
    c.env.DB.prepare('UPDATE auth_state SET enroll_failures = 0 WHERE id = 1'),
    c.env.DB.prepare(
      `INSERT INTO enroll_codes (code_hash, source, created_at, expires_at) VALUES (?1, 'device', ?2, ?3)`,
    ).bind(await hashEnrollCode(code), iso(now), iso(now + ENROLL_CODE_TTL_MS)),
  ]);
  return c.json({ code, expiresAt: iso(now + ENROLL_CODE_TTL_MS) });
});

// ── Registratie ───────────────────────────────────────────────────────────────

/** Registreren mag alleen als de registratie open is ÉN er een sessie of een grant is. */
async function registrationGate(c: Ctx, nowMs: number) {
  if (!(await registrationOpen(c.env.DB))) {
    return { error: forbidden(c, 'registration_closed', 'De registratie is gesloten.') } as const;
  }
  const session = c.get('session');
  const grant = session ? null : await getEnrollGrant(c.env.DB, c.req.raw, nowMs);
  if (!session && !grant) {
    return {
      error: forbidden(c, 'enrollment_required', 'Log in of wissel eerst een code in.'),
    } as const;
  }
  return { session, grant } as const;
}

auth.post('/register/options', async (c) => {
  const now = Date.now();
  const gate = await registrationGate(c, now);
  if ('error' in gate) return gate.error;

  const { rpID } = relyingParty(c);
  const existing = await c.env.DB.prepare('SELECT id, transports FROM passkeys').all<{
    id: string;
    transports: string | null;
  }>();

  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID,
    userID: USER_ID,
    userName: USER_NAME,
    userDisplayName: RP_NAME,
    attestationType: 'none',
    // Dit toestel niet twee keer registreren.
    excludeCredentials: existing.results.map((p) => ({
      id: p.id,
      transports: p.transports ? (JSON.parse(p.transports) as AuthenticatorTransport[]) : [],
    })),
    // Discoverable + gebruikersverificatie: de passkey is de enige factor.
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
  await saveChallenge(c.env.DB, options.challenge, 'register', now);
  return c.json(options);
});

auth.post('/register/verify', async (c) => {
  const now = Date.now();
  const gate = await registrationGate(c, now);
  if ('error' in gate) return gate.error;

  const body = (await readJson(c)) as
    { response?: RegistrationResponseJSON; name?: unknown } | undefined;
  const response = body?.response;
  if (!response?.response) return badRequest(c, 'Ongeldig registratie-antwoord.');

  const challenge = await consumeChallenge(
    c.env.DB,
    response.response.clientDataJSON,
    'register',
    now,
  );
  if (!challenge) return badRequest(c, 'De registratie is verlopen. Probeer opnieuw.');

  const { rpID, origin } = relyingParty(c);
  let info;
  try {
    const verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
    if (!verification.verified || !verification.registrationInfo)
      throw new Error('niet geverifieerd');
    info = verification.registrationInfo;
  } catch {
    return badRequest(c, 'De passkey kon niet geverifieerd worden.');
  }

  // Een grant geldt voor precies één registratie.
  if (gate.grant) {
    const used = await c.env.DB.prepare(
      'UPDATE enroll_grants SET used_at = ?2 WHERE token_hash = ?1 AND used_at IS NULL RETURNING token_hash',
    )
      .bind(gate.grant, iso(now))
      .first();
    if (!used) return forbidden(c, 'enrollment_required', 'Deze code is al gebruikt.');
  }

  const count = await passkeyCount(c.env.DB);
  const requested = typeof body?.name === 'string' ? body.name.trim().slice(0, 40) : '';
  const name = requested || `Passkey ${count + 1}`;
  const { credential } = info;

  const inserted = await c.env.DB.prepare(
    `INSERT INTO passkeys (id, public_key, counter, transports, device_type, backed_up, name, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
     ON CONFLICT (id) DO NOTHING RETURNING id`,
  )
    .bind(
      credential.id,
      toBase64Url(credential.publicKey),
      credential.counter,
      JSON.stringify(credential.transports ?? []),
      info.credentialDeviceType,
      info.credentialBackedUp ? 1 : 0,
      name,
      iso(now),
    )
    .first();
  if (!inserted) return c.json({ error: 'conflict', message: 'Deze passkey bestaat al.' }, 409);

  if (gate.grant) c.header('Set-Cookie', clearCookie(ENROLL_COOKIE), { append: true });
  if (!gate.session) {
    c.header('Set-Cookie', await createSession(c.env.DB, credential.id, now), { append: true });
  }
  return c.json({ ok: true, passkey: { id: credential.id, name }, passkeyCount: count + 1 });
});

// ── Login ─────────────────────────────────────────────────────────────────────

auth.post('/login/options', async (c) => {
  const now = Date.now();
  const blocked = await limited(c, [[LIMITS.login, clientIp(c.req.raw)]], now);
  if (blocked) return blocked;

  const options = await generateAuthenticationOptions({
    rpID: relyingParty(c).rpID,
    userVerification: 'required',
    // Leeg = discoverable credentials: de browser toont de passkeys voor dit domein.
    allowCredentials: [],
  });
  await saveChallenge(c.env.DB, options.challenge, 'login', now);
  return c.json(options);
});

auth.post('/login/verify', async (c) => {
  const now = Date.now();
  const blocked = await limited(c, [[LIMITS.login, clientIp(c.req.raw)]], now);
  if (blocked) return blocked;

  const body = (await readJson(c)) as { response?: AuthenticationResponseJSON } | undefined;
  const response = body?.response;
  if (!response?.response || typeof response.id !== 'string') return loginFailed(c);

  const challenge = await consumeChallenge(
    c.env.DB,
    response.response.clientDataJSON,
    'login',
    now,
  );
  if (!challenge) return loginFailed(c);

  const passkey = await c.env.DB.prepare(
    'SELECT id, public_key, counter, transports FROM passkeys WHERE id = ?1',
  )
    .bind(response.id)
    .first<{ id: string; public_key: string; counter: number; transports: string | null }>();
  if (!passkey) return loginFailed(c);

  const { rpID, origin } = relyingParty(c);
  let newCounter: number;
  try {
    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: passkey.id,
        publicKey: fromBase64Url(passkey.public_key),
        counter: passkey.counter,
        transports: passkey.transports
          ? (JSON.parse(passkey.transports) as AuthenticatorTransport[])
          : [],
      },
    });
    if (!verification.verified) return loginFailed(c);
    newCounter = verification.authenticationInfo.newCounter;
  } catch {
    return loginFailed(c);
  }

  await c.env.DB.prepare('UPDATE passkeys SET counter = ?2, last_used_at = ?3 WHERE id = ?1')
    .bind(passkey.id, newCounter, iso(now))
    .run();
  c.header('Set-Cookie', await createSession(c.env.DB, passkey.id, now));
  return c.json({ ok: true });
});

auth.post('/logout', async (c) => {
  const session = c.get('session');
  if (session) await deleteSession(c.env.DB, session.tokenHash);
  c.header('Set-Cookie', clearCookie(SESSION_COOKIE));
  return c.json({ ok: true });
});

// ── Beheer (alleen ingelogd; afgedwongen door de middleware in api.ts) ────────

auth.get('/passkeys', async (c) => {
  const session = c.get('session');
  const { results } = await c.env.DB.prepare(
    'SELECT id, name, created_at, last_used_at, backed_up FROM passkeys ORDER BY created_at',
  ).all<{
    id: string;
    name: string;
    created_at: string;
    last_used_at: string | null;
    backed_up: number;
  }>();
  return c.json({
    registrationOpen: await registrationOpen(c.env.DB),
    passkeys: results.map((p) => ({
      id: p.id,
      name: p.name,
      createdAt: p.created_at,
      lastUsedAt: p.last_used_at,
      /** Gesynct via iCloud/Google: bruikbaar op meerdere toestellen. */
      backedUp: p.backed_up === 1,
      current: p.id === session?.passkeyId,
    })),
  });
});

auth.delete('/passkeys/:id', async (c) => {
  const id = c.req.param('id');
  if ((await passkeyCount(c.env.DB)) <= 1) {
    return c.json(
      { error: 'last_passkey', message: 'De laatste passkey kan niet verwijderd worden.' },
      409,
    );
  }
  const [deleted] = await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM passkeys WHERE id = ?1 RETURNING id').bind(id),
    c.env.DB.prepare('DELETE FROM auth_sessions WHERE passkey_id = ?1').bind(id),
  ]);
  if (!deleted?.results.length)
    return c.json({ error: 'not_found', message: 'Passkey niet gevonden.' }, 404);
  return c.json({ ok: true });
});

/** Sluit de registratie. Heropenen kan alleen met `npm run reopen-registration`. */
auth.post('/registration/close', async (c) => {
  const body = (await readJson(c)) as { force?: unknown } | undefined;
  const count = await passkeyCount(c.env.DB);
  if (count < MIN_PASSKEYS_TO_CLOSE && body?.force !== true) {
    return c.json(
      {
        error: 'needs_two_passkeys',
        message: `Registreer eerst minstens ${MIN_PASSKEYS_TO_CLOSE} passkeys (bv. gsm + laptop).`,
        passkeyCount: count,
      },
      409,
    );
  }
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE auth_state SET registration_open = 0 WHERE id = 1'),
    // Openstaande codes en grants vervallen meteen.
    c.env.DB.prepare('DELETE FROM enroll_codes WHERE consumed_at IS NULL'),
    c.env.DB.prepare('DELETE FROM enroll_grants WHERE used_at IS NULL'),
  ]);
  return c.json({ ok: true, registrationOpen: false });
});
