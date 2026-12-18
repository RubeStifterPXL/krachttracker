// Lokale testclient voor de MCP-spike (geen claude.ai, geen Cloudflare-account nodig).
//   npm run dev            (in een ander venster, http://localhost:5180)
//   npm run mcp:smoke
// Doorloopt de OAuth-flow zoals claude.ai: registreren (DCR) → /authorize met een tijdelijke
// lokale dev-sessie → toestemming → token (PKCE). Daarna met de officiële MCP-SDK-client:
// tools oplijsten, ping en get_next_targets aanroepen, en een schrijfpoging (moet falen).
// Tokens en cookies worden nooit getoond. Weigert alles behalve localhost.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const BASE = process.env.KT_BASE_URL ?? 'http://localhost:5180';
if (new URL(BASE).hostname !== 'localhost') {
  console.error('mcp-smoke werkt alleen tegen localhost.');
  process.exit(1);
}
const REDIRECT = 'http://127.0.0.1:33418/callback';
const root = fileURLToPath(new URL('../../', import.meta.url));
const node = (args) => spawnSync('node', args, { cwd: root, stdio: 'inherit' });

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const cookiesOf = (res) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');

if (node(['worker/scripts/dev-session.mjs']).status !== 0) process.exit(1);
let failed = false;
try {
  const session = `__Host-kt_session=${readFileSync(`${root}.dev-session`, 'utf8').trim()}`;

  const reg = await fetch(`${BASE}/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'mcp-smoke (lokaal)',
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code'],
      response_types: ['code'],
    }),
  });
  const { client_id } = await reg.json();
  console.warn(`1. client geregistreerd (${reg.status})`);

  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  );
  const authUrl = `${BASE}/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: REDIRECT,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'smoke',
    scope: 'mcp:read',
    resource: `${BASE}/mcp`,
  })}`;
  const page = await fetch(authUrl, { headers: { Cookie: session } });
  const handle = /name="handle" value="([^"]+)"/.exec(await page.text())?.[1];
  if (!handle) throw new Error(`geen toestemmingsformulier (${page.status})`);
  console.warn(`2. toestemmingspagina getoond (${page.status})`);

  const approved = await fetch(authUrl, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      Cookie: `${session}; ${cookiesOf(page)}`,
      Origin: BASE,
    },
    body: new URLSearchParams({ handle, decision: 'approve' }),
  });
  const code = new URL(approved.headers.get('Location')).searchParams.get('code');
  console.warn(`3. toestemming gegeven (${approved.status}), code ontvangen`);

  const tokenRes = await fetch(`${BASE}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      client_id,
      code_verifier: verifier,
      resource: `${BASE}/mcp`,
    }),
  });
  const { access_token, scope } = await tokenRes.json();
  console.warn(`4. token ontvangen (${tokenRes.status}), scope: ${scope}`);

  const noToken = await fetch(`${BASE}/mcp`, { method: 'POST', body: '{}' });
  console.warn(`5. /mcp zonder token: ${noToken.status} (verwacht 401)`);
  if (noToken.status !== 401) failed = true;

  const client = new Client({ name: 'mcp-smoke', version: '0.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${access_token}` } },
    }),
  );
  const { tools } = await client.listTools();
  console.warn(
    `6. tools: ${tools.map((t) => `${t.name}${t.annotations?.readOnlyHint ? ' (alleen lezen)' : ''}`).join(', ')}`,
  );

  const ping = await client.callTool({ name: 'ping', arguments: {} });
  console.warn(`7. ping: ${ping.content[0].text.replace(/\s+/g, ' ')}`);

  const targets = await client.callTool({
    name: 'get_next_targets',
    arguments: { exercise: 'bench' },
  });
  const t = JSON.parse(targets.content[0].text);
  console.warn(
    `8. get_next_targets: ${t.exercise.name}: ${t.targets.map((x) => x.line).join(' | ')}`,
  );

  // Fase 6: elke leestool één keer, met de standaardwaarden (zoals Claude ze aanroept).
  for (const [name, args] of [
    ['list_templates', {}],
    ['get_exercise_history', { exercise: 'bench' }],
    ['get_prs', { exercise: 'bench' }],
    ['get_workouts', {}],
    ['get_weekly_volume', {}],
    ['get_bodyweight', {}],
    ['get_phases', {}],
    ['get_measurements', {}],
    [
      'calculate_batch',
      {
        total_g: 300,
        ingredients: [
          { name: 'citrulline malaat', gramsPerServing: 10 },
          { name: 'beta-alanine', gramsPerServing: 3.2 },
          { name: 'taurine', gramsPerServing: 2.5 },
          { name: 'tyrosine', gramsPerServing: 1.8 },
        ],
      },
    ],
  ]) {
    const r = await client.callTool({ name, arguments: args });
    if (r.isError) failed = true;
    // Alleen de vorm (sleutels en aantallen), nooit de inhoud.
    const data = JSON.parse(r.content[0].text);
    const shape = Object.entries(data)
      .map(([k, v]) => (Array.isArray(v) ? `${k}[${v.length}]` : k))
      .join(', ');
    console.warn(`   ${name}: ${r.isError ? 'FOUT' : 'ok'} (${shape})`);
  }

  const write = await client
    .callTool({ name: 'log_set', arguments: { weightKg: 100, reps: 5 } })
    .then((r) => (r.isError ? 'geweigerd (isError)' : 'NIET geweigerd'))
    .catch((e) => `geweigerd (${e.code ?? 'fout'})`);
  console.warn(`9. schrijfpoging log_set: ${write}`);
  if (write.startsWith('NIET')) failed = true;

  await client.close();
} catch (error) {
  failed = true;
  console.error(`mcp-smoke mislukt: ${error.message}`);
} finally {
  node(['worker/scripts/dev-session.mjs', '--remove']);
}
console.warn(failed ? 'RESULTAAT: MISLUKT' : 'RESULTAAT: OK');
process.exit(failed ? 1 : 0);
