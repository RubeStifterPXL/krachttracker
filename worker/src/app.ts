import type { Context } from 'hono';
import type { Session } from './auth/session';
import type { Env } from './env';

export type App = {
  Bindings: Env;
  Variables: {
    /** De geldige sessie van dit verzoek, of null. Gezet door de sessie-middleware. */
    session: Session | null;
  };
};

export type Ctx = Context<App>;

export function badRequest(c: Ctx, message: string, issues?: unknown) {
  return c.json({ error: 'bad_request', message, ...(issues ? { issues } : {}) }, 400);
}

export function notFound(c: Ctx, what: string) {
  return c.json({ error: 'not_found', message: `${what} niet gevonden.` }, 404);
}

export async function readJson(c: Ctx): Promise<unknown | undefined> {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
}
