import {
  aliasesFor,
  findExercise,
  formatTargetLine,
  nextTargets,
  searchExercises,
} from '@fit/core';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { listLive, loadLoggedSets } from '../db/queries';
import type { Env } from '../env';
import { readOnlyDb } from './readonly-db';

/**
 * MCP-server (fase 3b-spike): ALLEEN LEESTOOLS. Krijgt nooit de echte D1, alleen de
 * readOnlyDb-wrapper; het schrijfpad (runSync) wordt hier bewust niet geïmporteerd.
 */
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true } as const;

const json = (data: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
});

function buildServer(db: D1Database): McpServer {
  const server = new McpServer({ name: 'krachttracker', version: '0.1.0' });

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
        })),
      });
    },
  );

  server.registerTool(
    'get_next_targets',
    {
      title: 'Doelen volgende sessie',
      description:
        'Doelgewicht en rep-range per set voor de volgende sessie van een oefening ' +
        '(zelfde berekening als het logscherm). Aanvaardt id, naam, deel van de naam of een ' +
        'NL/EN-alias (bv. "bench"), hoofdletterongevoelig. Bij meerdere treffers krijg je de ' +
        'kandidaten terug; kies dan een id. Gebruik list_exercises als je de exacte naam niet kent.',
      inputSchema: {
        exercise: z
          .string()
          .min(1)
          .describe('Id, naam of alias. Gebruik list_exercises als je de exacte naam niet kent.'),
      },
      annotations: READ_ONLY,
    },
    async ({ exercise: query }) => {
      const found = findExercise(await listLive(db, 'exercises'), query);
      if (found.kind === 'none') {
        return {
          ...json({
            error: `Oefening "${query}" niet gevonden. Gebruik list_exercises om de namen en id's te zien.`,
          }),
          isError: true,
        };
      }
      if (found.kind === 'many') {
        return json({
          ambiguous: true,
          candidates: found.candidates.map((e) => ({ id: e.id, name: e.name })),
          hint: 'Meerdere oefeningen passen. Roep get_next_targets opnieuw aan met het id van de juiste.',
        });
      }
      const exercise = found.exercise;
      const history = await loadLoggedSets(db, { exerciseIds: [exercise.id] });
      const targets = nextTargets(exercise, history).map((t) => ({
        ...t,
        line: formatTargetLine(t),
      }));
      return json({ exercise: { id: exercise.id, name: exercise.name }, targets });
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
