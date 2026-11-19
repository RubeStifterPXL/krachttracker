/**
 * Origin van de app en WebAuthn RP-ID komen uit config (wrangler vars), nooit uit het
 * verzoek. Lokaal: wrangler.jsonc; productie: `env.production.vars` (fase 3b).
 * Een passkey is gebonden aan de RP-ID: een lokale passkey werkt dus niet in productie.
 */
export interface AppConfig {
  /** Bv. 'https://fit.example.com' (zonder slash op het einde). */
  readonly origin: string;
  /** Hostnaam van de origin of een hoger domein ervan, bv. 'example.com'. */
  readonly rpID: string;
}

export function appConfig(env: { APP_ORIGIN?: string; RP_ID?: string }): AppConfig {
  if (!env.APP_ORIGIN) throw new Error('Config ontbreekt: APP_ORIGIN.');
  let url: URL;
  try {
    url = new URL(env.APP_ORIGIN);
  } catch {
    throw new Error('Config ongeldig: APP_ORIGIN is geen URL.');
  }
  const rpID = env.RP_ID;
  if (!rpID) throw new Error('Config ontbreekt: RP_ID.');
  const host = url.hostname;
  if (host !== rpID && !host.endsWith(`.${rpID}`)) {
    throw new Error(`Config ongeldig: RP_ID "${rpID}" past niet bij APP_ORIGIN.`);
  }
  return { origin: url.origin, rpID };
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Fail closed: een LOKALE config (APP_ORIGIN op localhost) mag alleen op een loopback-host
 * antwoorden. Komt een verzoek binnen op bv. *.workers.dev terwijl de config lokaal is
 * (verkeerd gedeployd, zonder --env production), dan antwoordt de app nergens op.
 */
export function hostAllowed(
  env: { APP_ORIGIN?: string; RP_ID?: string },
  requestUrl: string,
): boolean {
  const { origin } = appConfig(env);
  if (!LOOPBACK.has(new URL(origin).hostname)) return true;
  return LOOPBACK.has(new URL(requestUrl).hostname);
}
