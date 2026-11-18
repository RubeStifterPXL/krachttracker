export interface RateLimitRule {
  /** Naam van de teller, bv. 'login'. */
  readonly bucket: string;
  readonly limit: number;
  readonly windowSeconds: number;
}

export interface RateLimitResult {
  readonly allowed: boolean;
  /** Seconden tot het venster afloopt (voor de Retry-After-header). */
  readonly retryAfterSeconds: number;
}

/**
 * Login en het inwisselen van een code, per IP-adres. Een passkey-handtekening of een code
 * van 125 bits is niet te raden; de limiet beschermt vooral tegen misbruik van resources.
 */
export const LIMITS = {
  /** options + verify samen: 20 per 5 minuten per IP. */
  login: { bucket: 'login', limit: 20, windowSeconds: 5 * 60 },
  /** Code inwisselen (eerste setup, tweede toestel, herstel): 5 per 15 minuten per IP… */
  enroll: { bucket: 'enroll', limit: 5, windowSeconds: 15 * 60 },
  /** …en 30 per 15 minuten over alle IP's samen (roterende adressen). */
  enrollGlobal: { bucket: 'enroll-all', limit: 30, windowSeconds: 15 * 60 },
  /**
   * OAuth (fase 3b): elke registratie schrijft in KV (gratis plan: 1000 writes/dag).
   * claude.ai registreert één keer per connector; 10 per uur per IP, 30 per uur in totaal.
   */
  oauthRegister: { bucket: 'oauth-register', limit: 10, windowSeconds: 60 * 60 },
  oauthRegisterGlobal: { bucket: 'oauth-register-all', limit: 30, windowSeconds: 60 * 60 },
  /** Token-endpoint (code inwisselen, refresh elk uur): 60 per 5 minuten per IP. */
  oauthToken: { bucket: 'oauth-token', limit: 60, windowSeconds: 5 * 60 },
} as const satisfies Record<string, RateLimitRule>;

/**
 * Telt één poging en zegt of ze nog binnen de limiet valt. Vaste vensters in D1;
 * de telling en de controle gebeuren in één atomair statement.
 */
export async function hitRateLimit(
  db: D1Database,
  rule: RateLimitRule,
  subject: string,
  nowMs: number,
): Promise<RateLimitResult> {
  const nowSeconds = Math.floor(nowMs / 1000);
  const windowStart = nowSeconds - (nowSeconds % rule.windowSeconds);
  const key = `${rule.bucket}:${subject}`;

  const [, counted] = await db.batch<{ count: number }>([
    // Oude vensters opruimen (alles ouder dan een dag).
    db.prepare('DELETE FROM rate_limits WHERE window_start < ?1').bind(nowSeconds - 86_400),
    db
      .prepare(
        `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
         ON CONFLICT (key, window_start) DO UPDATE SET count = count + 1
         RETURNING count`,
      )
      .bind(key, windowStart),
  ]);

  const count = counted?.results[0]?.count ?? 1;
  return {
    allowed: count <= rule.limit,
    retryAfterSeconds: windowStart + rule.windowSeconds - nowSeconds,
  };
}

/** IP-adres van de aanvrager zoals Cloudflare het doorgeeft; lokaal bestaat die header niet. */
export function clientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') ?? 'local';
}
