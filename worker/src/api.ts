import {
  addDays,
  calculateBatch,
  canonicalHistory,
  CORE_VERSION,
  formatTargetLine,
  isoWeekOf,
  isoWeekRange,
  isValidLocalDate,
  movingAverage7,
  nextTargets,
  phaseProgress,
  phaseZones,
  prsByReps,
  toLocalDate,
  weeklyVolume,
  type ExerciseRow,
  type LoggedSet,
  type MuscleMap,
} from '@fit/core';
import { Hono } from 'hono';
import { z } from 'zod';
import { badRequest, notFound, type App } from './app';
import { auth } from './auth/routes';
import { appConfig } from './config';
import { getSession } from './auth/session';
import { getLive, listLive, loadLoggedSets } from './db/queries';
import { parseSyncRequest, runSync, SyncInputError } from './sync';

function today(): string {
  return toLocalDate(new Date().toISOString());
}

function targetsFor(exercise: ExerciseRow, history: readonly LoggedSet[]) {
  return nextTargets(exercise, history).map((t) => ({ ...t, line: formatTargetLine(t) }));
}

const dateParam = z.string().refine(isValidLocalDate, { message: "Verwacht 'YYYY-MM-DD'." });
const rangeQuery = z.object({ from: dateParam.optional(), to: dateParam.optional() });

/** Standaard: de laatste 90 dagen t/m vandaag (Brussel). */
function resolveRange(q: { from?: string | undefined; to?: string | undefined }) {
  const to = q.to ?? today();
  const from = q.from ?? addDays(to, -90);
  return { from, to };
}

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
  if (!exercise) return notFound(c, 'Oefening');
  const history = await loadLoggedSets(c.env.DB, { exerciseIds: [exercise.id] });
  return c.json({
    exercise: { id: exercise.id, name: exercise.name },
    targets: targetsFor(exercise, history),
  });
});

/** Historie per sessie (nieuwste eerst), mét reps en opwarmsets — niet voor het logscherm. */
api.get('/exercises/:id/history', async (c) => {
  const exercise = await getLive(c.env.DB, 'exercises', c.req.param('id'));
  if (!exercise) return notFound(c, 'Oefening');
  const sets = canonicalHistory(await loadLoggedSets(c.env.DB, { exerciseIds: [exercise.id] }));

  const sessions = new Map<
    string,
    { sessionId: string; startedAt: string; date: string; sets: unknown[] }
  >();
  for (const s of sets) {
    let entry = sessions.get(s.sessionId);
    if (!entry) {
      entry = {
        sessionId: s.sessionId,
        startedAt: s.sessionStartedAt,
        date: toLocalDate(s.sessionStartedAt),
        sets: [],
      };
      sessions.set(s.sessionId, entry);
    }
    entry.sets.push({
      id: s.id,
      label: `${s.isWarmup ? 'W' : 'S'}${s.setNumber}`,
      setNumber: s.setNumber,
      isWarmup: s.isWarmup,
      weightKg: s.weightKg,
      reps: s.reps,
      rir: s.rir,
      note: s.note,
      range: s.range,
    });
  }
  return c.json({
    exercise: { id: exercise.id, name: exercise.name },
    sessions: [...sessions.values()].reverse(),
  });
});

api.get('/exercises/:id/prs', async (c) => {
  const exercise = await getLive(c.env.DB, 'exercises', c.req.param('id'));
  if (!exercise) return notFound(c, 'Oefening');
  const history = await loadLoggedSets(c.env.DB, { exerciseIds: [exercise.id] });
  return c.json({
    exercise: { id: exercise.id, name: exercise.name },
    prs: prsByReps(exercise.id, history),
  });
});

/** Doelen voor alle oefeningen van een sjabloondag, in de volgorde van die dag. */
api.get('/template-days/:id/targets', async (c) => {
  const day = await getLive(c.env.DB, 'templateDays', c.req.param('id'));
  if (!day) return notFound(c, 'Sjabloondag');

  const exercises = await listLive(
    c.env.DB,
    'exercises',
    'AND id IN (SELECT value FROM json_each(?1))',
    [JSON.stringify(day.exerciseIds)],
  );
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const history = await loadLoggedSets(c.env.DB, { exerciseIds: day.exerciseIds });

  return c.json({
    day: { id: day.id, name: day.name, templateId: day.templateId },
    exercises: day.exerciseIds.flatMap((id) => {
      const exercise = byId.get(id);
      return exercise
        ? [{ id: exercise.id, name: exercise.name, targets: targetsFor(exercise, history) }]
        : [];
    }),
  });
});

// ── Statistieken ──────────────────────────────────────────────────────────────

api.get('/volume', async (c) => {
  const week = c.req.query('week') ?? isoWeekOf(today());
  let range: { start: string; end: string };
  try {
    range = isoWeekRange(week);
  } catch {
    return badRequest(c, "Verwacht ?week=YYYY-Www, bv. '2026-W47'.");
  }
  // Ruime UTC-grenzen; /core bepaalt de week exact in Brusselse tijd.
  const sets = await loadLoggedSets(c.env.DB, {
    startedFrom: `${addDays(range.start, -1)}T00:00:00.000Z`,
    startedBefore: `${addDays(range.end, 2)}T00:00:00.000Z`,
  });
  const exercises = await listLive(c.env.DB, 'exercises');
  const muscles: MuscleMap = Object.fromEntries(exercises.map((e) => [e.id, e]));
  return c.json({ week, ...range, volume: weeklyVolume(sets, muscles, week) });
});

// ── Lichaam ───────────────────────────────────────────────────────────────────

api.get('/bodyweight', async (c) => {
  const q = rangeQuery.safeParse(c.req.query());
  if (!q.success) return badRequest(c, 'Ongeldige datum.', q.error.issues);
  const { from, to } = resolveRange(q.data);
  // 6 dagen extra zodat het 7-daags gemiddelde op `from` ook klopt.
  const rows = await listLive(c.env.DB, 'bodyweight', 'AND date >= ?1 AND date <= ?2', [
    addDays(from, -6),
    to,
  ]);
  const points = movingAverage7(rows).filter((p) => p.date >= from);
  return c.json({ from, to, points });
});

api.get('/phases', async (c) => {
  const [phases, weights] = await Promise.all([
    listLive(c.env.DB, 'phases'),
    listLive(c.env.DB, 'bodyweight'),
  ]);
  const zones = phaseZones(phases, today());
  return c.json(zones.map((zone) => ({ ...zone, progress: phaseProgress(zone, weights) })));
});

api.get('/measurements', async (c) => {
  const q = rangeQuery.extend({ site: z.string().optional() }).safeParse(c.req.query());
  if (!q.success) return badRequest(c, 'Ongeldige parameters.', q.error.issues);
  const { from, to } = resolveRange(q.data);
  const binds: unknown[] = [from, to];
  let where = 'AND date >= ?1 AND date <= ?2';
  if (q.data.site) {
    binds.push(q.data.site);
    where += ' AND site = ?3';
  }
  const rows = await listLive(c.env.DB, 'measurements', `${where} ORDER BY date, site`, binds);
  return c.json({ from, to, measurements: rows });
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
