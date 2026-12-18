import {
  aliasesFor,
  calculateBatch,
  findExercise,
  isValidLocalDate,
  searchExercises,
  type ExerciseRow,
} from '@fit/core';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { listLive } from '../db/queries';
import type { Env } from '../env';
import {
  bodyweightRange,
  exerciseHistory,
  exercisePrs,
  exerciseTargets,
  findByName,
  isValidIsoWeek,
  measurementsRange,
  phasesWithProgress,
  resolveRange,
  templateDayTargets,
  today,
  weekVolume,
  workoutsRange,
} from '../reads';
import { readOnlyDb } from './readonly-db';

/**
 * MCP-server: ALLEEN LEESTOOLS (CLAUDE.md: MCP v1 alleen lezend). Krijgt nooit de echte
 * D1, alleen de readOnlyDb-wrapper; het schrijfpad (runSync) wordt hier bewust niet
 * geïmporteerd. Alle berekeningen komen uit /core via ../reads (zelfde als de app).
 */
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true } as const;

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

const json = (data: unknown): ToolResult => ({
  content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
});
const fail = (error: string): ToolResult => ({ ...json({ error }), isError: true });

const date = (what: string) =>
  z
    .string()
    .refine(isValidLocalDate, { message: "Verwacht 'YYYY-MM-DD'." })
    .optional()
    .describe(what);

const EXERCISE_ARG = z
  .string()
  .min(1)
  .describe(
    'Id, naam, deel van de naam of NL/EN-alias (bv. "bench", "squat"). Gebruik list_exercises als je de exacte naam niet kent.',
  );

/** Oefening op id/naam/alias; bij 0 of meerdere treffers een bruikbaar antwoord voor Claude. */
async function resolveExercise(
  db: D1Database,
  query: string,
  tool: string,
): Promise<{ exercise: ExerciseRow } | { result: ToolResult }> {
  const found = findExercise(await listLive(db, 'exercises'), query);
  if (found.kind === 'none') {
    return {
      result: fail(
        `Oefening "${query}" niet gevonden. Gebruik list_exercises om de namen en id's te zien.`,
      ),
    };
  }
  if (found.kind === 'many') {
    return {
      result: json({
        ambiguous: true,
        candidates: found.candidates.map((e) => ({ id: e.id, name: e.name })),
        hint: `Meerdere oefeningen passen. Roep ${tool} opnieuw aan met het id van de juiste.`,
      }),
    };
  }
  return { exercise: found.exercise };
}

function checkRange(from?: string, to?: string): string | null {
  return from && to && from > to ? '`from` ligt na `to`.' : null;
}

function buildServer(db: D1Database): McpServer {
  const server = new McpServer({ name: 'krachttracker', version: '0.2.0' });

  server.registerTool(
    'ping',
    {
      title: 'Ping',
      description: 'Controleert de verbinding: servertijd en aantal oefeningen in de bibliotheek.',
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      const exercises = await listLive(db, 'exercises');
      return json({ serverTime: new Date().toISOString(), exerciseCount: exercises.length });
    },
  );

  // ── Oefeningen en sjablonen ─────────────────────────────────────────────────

  server.registerTool(
    'list_exercises',
    {
      title: 'Oefeningen oplijsten',
      description:
        'Alle oefeningen in de bibliotheek met id, naam (NL of EN), aliassen (NL+EN) en ' +
        'primaire/secundaire spiergroepen. Optioneel filteren op zoekterm (deel van naam of ' +
        'alias, bv. "bench") of spiergroep (bv. "borst", "rug", "quadriceps"). Gebruik dit ' +
        'eerst als je de exacte naam of het id van een oefening niet kent.',
      inputSchema: {
        query: z.string().optional().describe('Deel van de naam of een alias, bv. "bench"'),
        muscle: z
          .string()
          .optional()
          .describe('Spiergroep (NL), bv. "borst", "schouders", "rug", "hamstrings"'),
      },
      annotations: READ_ONLY,
    },
    async ({ query, muscle }) => {
      const all = await listLive(db, 'exercises');
      const found = searchExercises(all, {
        ...(query ? { query } : {}),
        ...(muscle ? { muscle } : {}),
      });
      return json({
        count: found.length,
        exercises: found.map((e) => ({
          id: e.id,
          name: e.name,
          aliases: aliasesFor(e.id),
          primaryMuscles: e.primaryMuscles,
          secondaryMuscles: e.secondaryMuscles,
          setCount: e.setCount,
          defaultRange: e.defaultRange,
          incrementKg: e.incrementKg,
        })),
      });
    },
  );

  server.registerTool(
    'list_templates',
    {
      title: "Trainingsschema's oplijsten",
      description:
        "Alle trainingsschema's (sjablonen) met hun dagen en de oefeningen per dag, in volgorde. " +
        'Gebruik dit om een sjabloondag te vinden voor get_next_targets.',
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      const [templates, days, exercises] = await Promise.all([
        listLive(db, 'templates'),
        listLive(db, 'templateDays'),
        listLive(db, 'exercises'),
      ]);
      const names = new Map(exercises.map((e) => [e.id, e.name]));
      return json({
        templates: templates
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((t) => ({
            id: t.id,
            name: t.name,
            days: days
              .filter((d) => d.templateId === t.id)
              .sort((a, b) => a.position - b.position)
              .map((d) => ({
                id: d.id,
                name: d.name,
                exercises: d.exerciseIds
                  .filter((id) => names.has(id))
                  .map((id) => ({ id, name: names.get(id) })),
              })),
          })),
      });
    },
  );

  // ── Kracht ──────────────────────────────────────────────────────────────────

  server.registerTool(
    'get_next_targets',
    {
      title: 'Doelen volgende sessie',
      description:
        'Doelgewicht en rep-range per set voor de volgende sessie (zelfde berekening als het ' +
        'logscherm), voor ÉÉN oefening (`exercise`) of voor alle oefeningen van een ' +
        'sjabloondag (`template_day`, naam of id; zie list_templates). Oefening: id, naam, ' +
        'deel van de naam of NL/EN-alias (bv. "bench"), hoofdletterongevoelig. Bij meerdere ' +
        'treffers krijg je de kandidaten terug; kies dan een id. Gebruik list_exercises als je ' +
        'de exacte naam niet kent.',
      inputSchema: {
        exercise: EXERCISE_ARG.optional(),
        template_day: z
          .string()
          .min(1)
          .optional()
          .describe('Naam of id van een sjabloondag, bv. "Push" of "Dag 1"'),
      },
      annotations: READ_ONLY,
    },
    async ({ exercise: query, template_day: dayQuery }) => {
      if ((query === undefined) === (dayQuery === undefined)) {
        return fail('Geef precies één van `exercise` of `template_day`.');
      }
      if (dayQuery !== undefined) {
        const [days, templates] = await Promise.all([
          listLive(db, 'templateDays'),
          listLive(db, 'templates'),
        ]);
        const templateNames = new Map(templates.map((t) => [t.id, t.name]));
        const found = findByName(days, dayQuery, (d) => [
          d.name,
          `${templateNames.get(d.templateId) ?? ''} ${d.name}`,
        ]);
        if (found.kind === 'none') {
          return fail(`Sjabloondag "${dayQuery}" niet gevonden. Gebruik list_templates.`);
        }
        if (found.kind === 'many') {
          return json({
            ambiguous: true,
            candidates: found.candidates.map((d) => ({
              id: d.id,
              name: d.name,
              template: templateNames.get(d.templateId) ?? null,
            })),
            hint: 'Meerdere dagen passen. Roep get_next_targets opnieuw aan met het id.',
          });
        }
        return json(await templateDayTargets(db, found.item));
      }
      const r = await resolveExercise(db, query as string, 'get_next_targets');
      return 'result' in r ? r.result : json(await exerciseTargets(db, r.exercise));
    },
  );

  server.registerTool(
    'get_exercise_history',
    {
      title: 'Historie van een oefening',
      description:
        'Alle gelogde sessies van één oefening (nieuwste eerst) met per set gewicht, reps, ' +
        'RIR, notitie en de rep-range die toen gold. Opwarmsets heten W1, W2…, werksets S1, ' +
        "S2…; opwarmsets tellen niet voor progressie, PR's of volume.",
      inputSchema: { exercise: EXERCISE_ARG },
      annotations: READ_ONLY,
    },
    async ({ exercise }) => {
      const r = await resolveExercise(db, exercise, 'get_exercise_history');
      return 'result' in r ? r.result : json(await exerciseHistory(db, r.exercise));
    },
  );

  server.registerTool(
    'get_prs',
    {
      title: "PR's per aantal reps",
      description:
        'Persoonlijke records van één oefening: het zwaarste gewicht per exact aantal reps ' +
        '(werksets; bij gelijk gewicht telt de vroegste set).',
      inputSchema: { exercise: EXERCISE_ARG },
      annotations: READ_ONLY,
    },
    async ({ exercise }) => {
      const r = await resolveExercise(db, exercise, 'get_prs');
      return 'result' in r ? r.result : json(await exercisePrs(db, r.exercise));
    },
  );

  server.registerTool(
    'get_workouts',
    {
      title: 'Trainingen in een periode',
      description:
        'Alle trainingen (sessies) met een startdatum (Brussel) tussen `from` en `to`, oudste ' +
        'eerst, met per oefening de sets (gewicht, reps, RIR, notitie). Standaard: de laatste ' +
        '30 dagen.',
      inputSchema: {
        from: date("Eerste dag 'YYYY-MM-DD' (standaard: 30 dagen voor `to`)"),
        to: date("Laatste dag 'YYYY-MM-DD' (standaard: vandaag)"),
      },
      annotations: READ_ONLY,
    },
    async ({ from, to }) => {
      const bad = checkRange(from, to);
      if (bad) return fail(bad);
      const range = resolveRange({ from, to }, 30);
      return json(await workoutsRange(db, range.from, range.to));
    },
  );

  server.registerTool(
    'get_weekly_volume',
    {
      title: 'Weekvolume per spiergroep',
      description:
        'Aantal harde sets per spiergroep in een ISO-week (maandag–zondag, Brussel): ' +
        'primaire spiergroep 1, secundaire 0,5; opwarmsets tellen niet. Standaard: deze week.',
      inputSchema: {
        week: z
          .string()
          .optional()
          .describe("ISO-week 'YYYY-Www', bv. '2026-W51' (standaard: deze week)"),
      },
      annotations: READ_ONLY,
    },
    async ({ week }) => {
      if (week !== undefined && !isValidIsoWeek(week)) {
        return fail("Verwacht een ISO-week 'YYYY-Www', bv. '2026-W51'.");
      }
      return json(await weekVolume(db, week));
    },
  );

  // ── Lichaam ─────────────────────────────────────────────────────────────────

  server.registerTool(
    'get_bodyweight',
    {
      title: 'Lichaamsgewicht',
      description:
        'Dagelijks gewicht (kg) met het 7-daags voortschrijdend gemiddelde, tussen `from` en ' +
        '`to`. Standaard: de laatste 90 dagen.',
      inputSchema: {
        from: date("Eerste dag 'YYYY-MM-DD' (standaard: 90 dagen voor `to`)"),
        to: date("Laatste dag 'YYYY-MM-DD' (standaard: vandaag)"),
      },
      annotations: READ_ONLY,
    },
    async ({ from, to }) => {
      const bad = checkRange(from, to);
      if (bad) return fail(bad);
      const range = resolveRange({ from, to });
      return json(await bodyweightRange(db, range.from, range.to));
    },
  );

  server.registerTool(
    'get_phases',
    {
      title: 'Bulk/cut-fases en voortgang',
      description:
        'Alle fases (bulk of cut) met start- en einddatum, optioneel doelgewicht, en de ' +
        'voortgang: gewichtsverandering per week op basis van het 7-daags gemiddelde, of de ' +
        'fase "op schema" ligt (gemiddelde beweegt in de richting van de fase) en, met ' +
        'doelgewicht, de geschatte weken tot het doel. `current: true` = de fase die nu loopt. ' +
        'Gebruik dit voor vragen als "ligt mijn cut op schema?".',
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => json({ today: today(), phases: await phasesWithProgress(db) }),
  );

  server.registerTool(
    'get_measurements',
    {
      title: 'Omtrekmetingen',
      description:
        'Omtrekmetingen in cm (bv. taille, borst, armen) tussen `from` en `to`, optioneel voor ' +
        'één plek (`site`). Standaard: de laatste 90 dagen.',
      inputSchema: {
        from: date("Eerste dag 'YYYY-MM-DD'"),
        to: date("Laatste dag 'YYYY-MM-DD'"),
        site: z.string().optional().describe('Plek, bv. "taille"'),
      },
      annotations: READ_ONLY,
    },
    async ({ from, to, site }) => {
      const bad = checkRange(from, to);
      if (bad) return fail(bad);
      const range = resolveRange({ from, to });
      return json(await measurementsRange(db, range.from, range.to, site));
    },
  );

  // ── Supplementen ────────────────────────────────────────────────────────────

  server.registerTool(
    'calculate_batch',
    {
      title: 'Supplement-batch berekenen',
      description:
        'Berekent een batch van een supplementmengeling (rekent alleen, slaat niets op): ' +
        'porties = afgerond(totaal / portiegewicht), minimum 1; geeft het werkelijke ' +
        'totaalgewicht en gram per ingrediënt (1 decimaal). Gebruik een opgeslagen formule ' +
        '(`formula`, naam of id) OF losse `ingredients`.',
      inputSchema: {
        total_g: z.number().positive().describe('Gewenst (ongeveer) totaalgewicht in gram'),
        formula: z.string().min(1).optional().describe('Naam of id van een opgeslagen formule'),
        ingredients: z
          .array(z.object({ name: z.string().min(1), gramsPerServing: z.number().positive() }))
          .optional()
          .describe('Losse ingrediënten met gram per portie'),
      },
      annotations: READ_ONLY,
    },
    async ({ total_g, formula, ingredients }) => {
      if ((formula === undefined) === (ingredients === undefined)) {
        return fail('Geef precies één van `formula` of `ingredients`.');
      }
      let used = ingredients ?? [];
      let formulaInfo: { id: string; name: string } | null = null;
      if (formula !== undefined) {
        const formulas = await listLive(db, 'formulas');
        const found = findByName(formulas, formula, (f) => [f.name]);
        if (found.kind !== 'one') {
          return fail(
            found.kind === 'none'
              ? `Formule "${formula}" niet gevonden. Opgeslagen formules: ${
                  formulas.map((f) => f.name).join(', ') || 'geen'
                }.`
              : `Meerdere formules passen: ${found.candidates.map((f) => f.name).join(', ')}.`,
          );
        }
        used = found.item.ingredients;
        formulaInfo = { id: found.item.id, name: found.item.name };
      }
      const result = calculateBatch(used, total_g);
      if (!result.ok)
        return { ...json({ error: 'Ongeldige formule', issues: result.issues }), isError: true };
      return json({ formula: formulaInfo, ...result.value });
    },
  );

  return server;
}

/** Stateless Streamable HTTP: per verzoek een server + transport, JSON-antwoorden. */
export const mcpHandler = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const server = buildServer(readOnlyDb(env.DB));
    // Geen sessionIdGenerator = stateless (geen MCP-sessies, geen Durable Object nodig).
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(request);
  },
};
