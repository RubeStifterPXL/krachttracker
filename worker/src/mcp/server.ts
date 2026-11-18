import { formatTargetLine, nextTargets } from '@fit/core';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { getLive, listLive, loadLoggedSets } from '../db/queries';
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
    'get_next_targets',
    {
      title: 'Doelen volgende sessie',
      description:
        'Doelgewicht en rep-range per set voor de volgende sessie van een oefening ' +
        '(zelfde berekening als het logscherm). Geef de naam (hoofdletterongevoelig) of het id.',
      inputSchema: { exercise: z.string().min(1).describe('Naam of id van de oefening') },
      annotations: READ_ONLY,
    },
    async ({ exercise: query }) => {
      const byId = await getLive(db, 'exercises', query);
      const wanted = query.trim().toLowerCase();
      const exercise =
        byId ??
        (await listLive(db, 'exercises')).find((e) => e.name.trim().toLowerCase() === wanted);
      if (!exercise) {
        return { ...json({ error: `Oefening "${query}" niet gevonden.` }), isError: true };
      }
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
