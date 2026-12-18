import { calculateBatch, CORE_VERSION, isValidLocalDate } from '@fit/core';
import { Hono } from 'hono';
import { z } from 'zod';
import { badRequest, notFound, type App } from './app';
import { auth } from './auth/routes';
import { appConfig } from './config';
import { getSession } from './auth/session';
import { getLive, listLive } from './db/queries';
import {
  bodyweightRange,
  exerciseHistory,
  exercisePrs,
  exerciseTargets,
  isValidIsoWeek,
  measurementsRange,
  phasesWithProgress,
  resolveRange,
  templateDayTargets,
  weekVolume,
} from './reads';
import { parseSyncRequest, runSync, SyncInputError } from './sync';

const dateParam = z.string().refine(isValidLocalDate, { message: "Verwacht 'YYYY-MM-DD'." });
const rangeQuery = z.object({ from: dateParam.optional(), to: dateParam.optional() });

export const api = new Hono<App>().basePath('/api');

api.onError((err, c) => {
  console.error('API-fout', err instanceof Error ? err.message : 'onbekend');
  return c.json({ error: 'internal_error', message: 'Er ging iets mis op de server.' }, 500);
});

api.notFound((c) => c.json({ error: 'not_found', message: 'Onbekend API-pad.' }, 404));

// ── Beveiliging: geldt voor ALLE /api-routes ──────────────────────────────────

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF: elk muterend verzoek moet een Origin-header hebben die exact overeenkomt met de
 * origin van de app zelf. Browsers sturen Origin altijd mee bij POST/PUT/PATCH/DELETE en
 * een andere site kan die header niet vervalsen. Samen met SameSite=Strict op de cookie.
 */
api.use('*', async (c, next) => {
  if (!SAFE_METHODS.has(c.req.method)) {
    const origin = c.req.header('Origin');
    if (!origin || origin !== appConfig(c.env).origin) {
      return c.json({ error: 'bad_origin', message: 'Verzoek komt niet van de app zelf.' }, 403);
    }
  }
  return next();
});

/** Laadt de sessie (indien aanwezig) en stuurt een verlengde cookie mee terug. */
api.use('*', async (c, next) => {
  const session = await getSession(c.env.DB, c.req.raw, Date.now());
  c.set('session', session);
  await next();
  if (session?.refreshedCookie && !c.res.headers.has('Set-Cookie')) {
    c.res.headers.append('Set-Cookie', session.refreshedCookie);
  }
});

/** Routes die zonder sessie bereikbaar zijn. Al de rest vereist een ingelogde sessie. */
const PUBLIC_PATHS = new Set([
  '/api/health',
  '/api/auth/status',
  '/api/auth/login/options',
  '/api/auth/login/verify',
  '/api/auth/logout',
  '/api/auth/enroll/redeem',
  '/api/auth/enroll/cancel',
  // Registreren controleert zelf: registratie open + (sessie of ingewisselde code).
  '/api/auth/register/options',
  '/api/auth/register/verify',
]);

api.use('*', async (c, next) => {
  if (!c.get('session') && !PUBLIC_PATHS.has(c.req.path)) {
    return c.json({ error: 'unauthorized', message: 'Niet ingelogd.' }, 401);
  }
  return next();
});

api.get('/health', (c) => c.json({ ok: true, core: CORE_VERSION }));

api.route('/auth', auth);

// ── Sync: het enige schrijfpad ────────────────────────────────────────────────

api.post('/sync', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return badRequest(c, 'Body is geen geldige JSON.');
  }
  try {
    const req = parseSyncRequest(body);
    return c.json(await runSync(c.env.DB, req, Date.now()));
  } catch (err) {
    if (err instanceof SyncInputError) return badRequest(c, err.message);
    throw err;
  }
});

// ── Oefeningen en progressie ──────────────────────────────────────────────────

api.get('/exercises', async (c) => {
  const rows = await listLive(c.env.DB, 'exercises', 'ORDER BY name COLLATE NOCASE');
  return c.json(rows);
});

api.get('/exercises/:id', async (c) => {
  const row = await getLive(c.env.DB, 'exercises', c.req.param('id'));
  return row ? c.json(row) : notFound(c, 'Oefening');
});

api.get('/exercises/:id/targets', async (c) => {
  const exercise = await getLive(c.env.DB, 'exercises', c.req.param('id'));
  return exercise ? c.json(await exerciseTargets(c.env.DB, exercise)) : notFound(c, 'Oefening');
});

/** Historie per sessie (nieuwste eerst), mét reps en opwarmsets — niet voor het logscherm. */
api.get('/exercises/:id/history', async (c) => {
  const exercise = await getLive(c.env.DB, 'exercises', c.req.param('id'));
  return exercise ? c.json(await exerciseHistory(c.env.DB, exercise)) : notFound(c, 'Oefening');
});

api.get('/exercises/:id/prs', async (c) => {
  const exercise = await getLive(c.env.DB, 'exercises', c.req.param('id'));
  return exercise ? c.json(await exercisePrs(c.env.DB, exercise)) : notFound(c, 'Oefening');
});

/** Doelen voor alle oefeningen van een sjabloondag, in de volgorde van die dag. */
api.get('/template-days/:id/targets', async (c) => {
  const day = await getLive(c.env.DB, 'templateDays', c.req.param('id'));
  return day ? c.json(await templateDayTargets(c.env.DB, day)) : notFound(c, 'Sjabloondag');
});

// ── Statistieken ──────────────────────────────────────────────────────────────

api.get('/volume', async (c) => {
  const week = c.req.query('week');
  if (week !== undefined && !isValidIsoWeek(week)) {
    return badRequest(c, "Verwacht ?week=YYYY-Www, bv. '2026-W47'.");
  }
  return c.json(await weekVolume(c.env.DB, week));
});

// ── Lichaam ───────────────────────────────────────────────────────────────────

api.get('/bodyweight', async (c) => {
  const q = rangeQuery.safeParse(c.req.query());
  if (!q.success) return badRequest(c, 'Ongeldige datum.', q.error.issues);
  const { from, to } = resolveRange(q.data);
  return c.json(await bodyweightRange(c.env.DB, from, to));
});

api.get('/phases', async (c) => c.json(await phasesWithProgress(c.env.DB)));

api.get('/measurements', async (c) => {
  const q = rangeQuery.extend({ site: z.string().optional() }).safeParse(c.req.query());
  if (!q.success) return badRequest(c, 'Ongeldige parameters.', q.error.issues);
  const { from, to } = resolveRange(q.data);
  return c.json(await measurementsRange(c.env.DB, from, to, q.data.site));
});

// ── Supplementen ──────────────────────────────────────────────────────────────

const batchBody = z.union([
  z.object({ formulaId: z.string().min(1), totalG: z.number() }),
  z.object({
    ingredients: z.array(z.object({ name: z.string().min(1), gramsPerServing: z.number() })),
    totalG: z.number(),
  }),
]);

/** Pure berekening; schrijft niets. Met `formulaId` of met losse ingrediënten. */
api.post('/batch/calculate', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return badRequest(c, 'Body is geen geldige JSON.');
  }
  const parsed = batchBody.safeParse(body);
  if (!parsed.success)
    return badRequest(c, 'Geef formulaId of ingredients, plus totalG.', parsed.error.issues);

  let ingredients = 'ingredients' in parsed.data ? parsed.data.ingredients : null;
  let formula: { id: string; name: string } | null = null;
  if ('formulaId' in parsed.data) {
    const row = await getLive(c.env.DB, 'formulas', parsed.data.formulaId);
    if (!row) return notFound(c, 'Formule');
    ingredients = row.ingredients;
    formula = { id: row.id, name: row.name };
  }

  const result = calculateBatch(ingredients ?? [], parsed.data.totalG);
  if (!result.ok) return badRequest(c, 'Ongeldige formule of totaalgewicht.', result.issues);
  return c.json({ formula, ...result.value });
});
