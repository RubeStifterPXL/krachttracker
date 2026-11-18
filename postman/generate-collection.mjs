// Genereert de Postman-collectie (v2.1) en de lokale environment.
// Uitvoeren: node postman/generate-collection.mjs
// Aanpassen? Wijzig dit script en genereer opnieuw; bewerk de JSON niet met de hand.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Elk verzoek gedraagt zich als de app: sessiecookie (token uit .dev-session, via
 * `--env-var`, zie postman/run.mjs) en een Origin-header voor de CSRF-controle.
 * `auth: false` = zonder cookie; `origin: null` = zonder Origin, of een andere waarde.
 */
function req(
  name,
  method,
  path,
  { body, tests = [], pre = [], auth = true, origin = '{{baseUrl}}' } = {},
) {
  const [pathname, search] = path.split('?');
  const events = [];
  if (pre.length)
    events.push({ listen: 'prerequest', script: { type: 'text/javascript', exec: pre } });
  if (tests.length)
    events.push({ listen: 'test', script: { type: 'text/javascript', exec: tests } });
  const url = {
    raw: `{{baseUrl}}${path}`,
    host: ['{{baseUrl}}'],
    path: pathname.replace(/^\//, '').split('/'),
  };
  if (search) {
    url.query = search.split('&').map((kv) => {
      const [key, value] = kv.split('=');
      return { key, value };
    });
  }
  const request = { method, header: [], url };
  if (auth) request.header.push({ key: 'Cookie', value: '__Host-kt_session={{sessionToken}}' });
  if (origin !== null) request.header.push({ key: 'Origin', value: origin });
  if (body !== undefined) {
    request.header.push({ key: 'Content-Type', value: 'application/json' });
    request.body = {
      mode: 'raw',
      raw: typeof body === 'string' ? body : JSON.stringify(body, null, 2),
      options: { raw: { language: 'json' } },
    };
  }
  return { name, event: events, request };
}

const sync = (changes, since = 0) => ({ since, changes });
const set = (over) => ({
  exerciseId: '{{exerciseId}}',
  setNumber: 1,
  isWarmup: false,
  weightKg: 30,
  reps: 8,
  rir: null,
  note: null,
  range: { min: 6, max: 10 },
  deletedAt: null,
  ...over,
});
const exercise = (over = {}) => ({
  id: '{{exerciseId}}',
  name: 'Postman-test {{runId}}',
  incrementKg: 2,
  setCount: 2,
  defaultRange: { min: 6, max: 10 },
  sameRangeForAllSets: true,
  setRanges: {},
  startWeightKg: null,
  primaryMuscles: ['borst'],
  secondaryMuscles: ['triceps'],
  updatedAt: '{{t0}}',
  deletedAt: null,
  ...over,
});

const status = (code) => `pm.test('status ${code}', () => pm.response.to.have.status(${code}));`;

/** Controleert welke ids (namen van collectievariabelen) overgenomen/genegeerd werden. */
const results = (entity, applied, ignored) => [
  status(200),
  'const r = pm.response.json();',
  'const ids = (names) => names.map((n) => pm.collectionVariables.get(n));',
  "pm.test('geen geweigerde rijen', () => pm.expect(r.rejected).to.eql([]));",
  `pm.test('${entity} overgenomen: ${applied.join(', ') || '-'}', () => pm.expect(r.results.${entity}.applied).to.eql(ids(${JSON.stringify(applied)})));`,
  `pm.test('${entity} genegeerd: ${ignored.join(', ') || '-'}', () => pm.expect(r.results.${entity}.ignored).to.eql(ids(${JSON.stringify(ignored)})));`,
];

const targets = (expected, lines) => [
  status(200),
  'const t = pm.response.json().targets;',
  `pm.test('doelgewichten ${JSON.stringify(expected)}', () => pm.expect(t.map((x) => x.targetWeightKg)).to.eql(${JSON.stringify(expected)}));`,
  ...(lines
    ? [
        `pm.test('logscherm-regels', () => pm.expect(t.map((x) => x.line)).to.eql(${JSON.stringify(lines)}));`,
      ]
    : []),
  "pm.test('geen vorige reps in het antwoord', () => pm.expect(pm.response.text()).to.not.include('reps'));",
];

const sessionBody = sync({
  sessions: [
    {
      id: '{{sessionId}}',
      startedAt: '{{startedAt}}',
      templateDayId: null,
      note: null,
      updatedAt: '{{t1}}',
      deletedAt: null,
    },
  ],
  sets: [
    set({
      id: '{{setA}}',
      sessionId: '{{sessionId}}',
      setNumber: 1,
      weightKg: 30,
      reps: 11,
      updatedAt: '{{t1}}',
    }),
    set({
      id: '{{setB}}',
      sessionId: '{{sessionId}}',
      setNumber: 2,
      weightKg: 30,
      reps: 8,
      updatedAt: '{{t1}}',
    }),
  ],
});

const setup = [
  '// Unieke ids en tijdstempels per run: de lokale dev-database blijft bestaan tussen runs.',
  'const runId = Date.now().toString(36);',
  'const base = Date.now() - 5 * 60 * 1000;',
  'const iso = (ms) => new Date(ms).toISOString();',
  'const v = {',
  '  runId,',
  '  exerciseId: `pm-ex-${runId}`,',
  '  sessionId: `pm-sess-${runId}`,',
  '  setA: `pm-a-${runId}`,',
  '  setB: `pm-b-${runId}`,',
  '  setA2: `pm-a2-${runId}`,',
  '  startedAt: iso(base - 60 * 60 * 1000),',
  '  future: iso(Date.now() + 60 * 60 * 1000),',
  '};',
  'for (let i = 0; i <= 5; i++) v[`t${i}`] = iso(base + i * 1000);',
  'Object.entries(v).forEach(([k, val]) => pm.collectionVariables.set(k, val));',
];

const items = [
  req('Health', 'GET', '/api/health', {
    pre: setup,
    tests: [
      status(200),
      "pm.test('ok', () => pm.expect(pm.response.json().ok).to.eql(true));",
      "pm.test('nooit gecachet', () => pm.expect(pm.response.headers.get('Cache-Control')).to.eql('no-store'));",
    ],
  }),
  req('Zonder sessie: data-endpoint geeft 401', 'GET', '/api/exercises', {
    auth: false,
    tests: [status(401)],
  }),
  req('Vreemde Origin: muterend verzoek geeft 403', 'POST', '/api/sync', {
    body: sync({}),
    origin: 'https://kwaadaardig.example',
    tests: [
      status(403),
      "pm.test('foutcode bad_origin', () => pm.expect(pm.response.json().error).to.eql('bad_origin'));",
    ],
  }),
  req('Zonder Origin: muterend verzoek geeft 403', 'POST', '/api/sync', {
    body: sync({}),
    origin: null,
    tests: [status(403)],
  }),
  req('Auth-status: ingelogd met de dev-sessie', 'GET', '/api/auth/status', {
    tests: [
      status(200),
      "pm.test('authenticated', () => pm.expect(pm.response.json().authenticated).to.eql(true));",
    ],
  }),
  req('Eerste pull', 'POST', '/api/sync', {
    body: sync({}),
    tests: [
      status(200),
      'const r = pm.response.json();',
      "pm.test('serverTime is canoniek en actueel', () => { pm.expect(r.serverTime).to.match(/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$/); pm.expect(Math.abs(Date.parse(r.serverTime) - Date.now())).to.be.below(60000); });",
      "pm.test('seed-oefeningen aanwezig', () => pm.expect(r.changes.exercises.filter((e) => e.deletedAt === null).length).to.be.at.least(32));",
      "pm.test('cursor >= 1', () => pm.expect(r.cursor).to.be.at.least(1));",
      "pm.collectionVariables.set('cursorStart', r.cursor);",
    ],
  }),
  req('Oefening aanmaken', 'POST', '/api/sync', {
    body: sync({ exercises: [exercise()] }),
    tests: results('exercises', ['exerciseId'], []),
  }),
  req('Sessie met 2 sets pushen', 'POST', '/api/sync', {
    body: sessionBody,
    tests: results('sets', ['setA', 'setB'], []),
  }),
  req('Doelen na sessie 1', 'GET', '/api/exercises/{{exerciseId}}/targets', {
    tests: targets([32, 30], ['S1 32 kg · 6–10', 'S2 30 kg · 6–10']),
  }),
  req('Dubbele sync (zelfde push opnieuw)', 'POST', '/api/sync', {
    body: sessionBody,
    tests: results('sets', [], ['setA', 'setB']),
  }),
  req('Doelen na dubbele sync (ongewijzigd)', 'GET', '/api/exercises/{{exerciseId}}/targets', {
    tests: targets([32, 30]),
  }),
  req('Vervangende set op slot S1 (komt eerst aan)', 'POST', '/api/sync', {
    body: sync({
      sets: [
        set({
          id: '{{setA2}}',
          sessionId: '{{sessionId}}',
          setNumber: 1,
          weightKg: 32,
          reps: 11,
          updatedAt: '{{t3}}',
        }),
      ],
    }),
    tests: results('sets', ['setA2'], []),
  }),
  req('Tombstone voor de oude S1 (komt later aan)', 'POST', '/api/sync', {
    body: sync({
      sets: [
        set({
          id: '{{setA}}',
          sessionId: '{{sessionId}}',
          setNumber: 1,
          weightKg: 30,
          reps: 11,
          updatedAt: '{{t2}}',
          deletedAt: '{{t2}}',
        }),
      ],
    }),
    tests: results('sets', ['setA'], []),
  }),
  req('Oude retry van S1 na de delete', 'POST', '/api/sync', {
    body: sync({
      sets: [
        set({
          id: '{{setA}}',
          sessionId: '{{sessionId}}',
          setNumber: 1,
          weightKg: 30,
          reps: 11,
          updatedAt: '{{t1}}',
        }),
      ],
    }),
    tests: results('sets', [], ['setA']),
  }),
  req('Doelen na delete + vervanging', 'GET', '/api/exercises/{{exerciseId}}/targets', {
    tests: targets([34, 30]),
  }),
  req('Werkset S2 wordt opwarmset W1 (hernummering)', 'POST', '/api/sync', {
    body: sync({
      sets: [
        set({
          id: '{{setB}}',
          sessionId: '{{sessionId}}',
          setNumber: 1,
          isWarmup: true,
          weightKg: 30,
          reps: 8,
          updatedAt: '{{t4}}',
        }),
      ],
    }),
    tests: results('sets', ['setB'], []),
  }),
  req('Doelen na hernummering', 'GET', '/api/exercises/{{exerciseId}}/targets', {
    tests: targets([34, null]),
  }),
  req(
    'Historie: W1 en de nieuwe S1, niet de verwijderde',
    'GET',
    '/api/exercises/{{exerciseId}}/history',
    {
      tests: [
        status(200),
        'const s = pm.response.json().sessions;',
        'const show = (x) => `${x.label} ${x.weightKg}x${x.reps}`;',
        "pm.test('één sessie met W1 30x8 en S1 32x11', () => pm.expect(s.map((x) => x.sets.map(show))).to.eql([['W1 30x8', 'S1 32x11']]));",
      ],
    },
  ),
  req('Pull vanaf de startcursor bevat de tombstone', 'POST', '/api/sync', {
    body: '{ "since": {{cursorStart}}, "changes": {} }',
    tests: [
      status(200),
      'const r = pm.response.json();',
      "const a = r.changes.sets.find((x) => x.id === pm.collectionVariables.get('setA'));",
      "pm.test('oude S1 is een tombstone', () => pm.expect(a.deletedAt).to.eql(pm.collectionVariables.get('t2')));",
      "pm.test('cursor is opgeschoven', () => pm.expect(r.cursor).to.be.above(Number(pm.collectionVariables.get('cursorStart'))));",
    ],
  }),
  req('Tijdstip in de toekomst wordt geweigerd', 'POST', '/api/sync', {
    body: sync({
      sets: [
        set({
          id: 'pm-future-{{runId}}',
          sessionId: '{{sessionId}}',
          setNumber: 2,
          updatedAt: '{{future}}',
        }),
      ],
    }),
    tests: [
      status(200),
      'const r = pm.response.json();',
      "pm.test('geweigerd met reason clock', () => pm.expect(r.rejected.map((x) => [x.id, x.reason, x.issues[0].code])).to.eql([['pm-future-' + pm.collectionVariables.get('runId'), 'clock', 'timestamp_in_future']]));",
    ],
  }),
  req('Ongeldige JSON geeft 400', 'POST', '/api/sync', {
    body: '{ dit is geen json',
    tests: [
      status(400),
      "pm.test('foutcode', () => pm.expect(pm.response.json().error).to.eql('bad_request'));",
    ],
  }),
  req('Batchcalculator: testgeval 300 g', 'POST', '/api/batch/calculate', {
    body: {
      totalG: 300,
      ingredients: [
        { name: 'citrulline malaat', gramsPerServing: 10 },
        { name: 'beta-alanine', gramsPerServing: 3.2 },
        { name: 'taurine', gramsPerServing: 2.5 },
        { name: 'tyrosine', gramsPerServing: 1.8 },
      ],
    },
    tests: [
      status(200),
      'const r = pm.response.json();',
      "pm.test('17 porties van 17,5 g = 297,5 g', () => { pm.expect(r.servings).to.eql(17); pm.expect(r.servingG).to.eql(17.5); pm.expect(r.totalG).to.eql(297.5); });",
      "pm.test('gram per ingrediënt', () => pm.expect(r.ingredients.map((i) => i.grams)).to.eql([170, 54.4, 42.5, 30.6]));",
    ],
  }),
  req('Opruimen: testoefening verwijderen', 'POST', '/api/sync', {
    body: sync({ exercises: [exercise({ updatedAt: '{{t5}}', deletedAt: '{{t5}}' })] }),
    tests: results('exercises', ['exerciseId'], []),
  }),
  req('Verwijderde oefening geeft 404', 'GET', '/api/exercises/{{exerciseId}}', {
    tests: [status(404)],
  }),
];

const collection = {
  info: {
    name: 'Krachttracker API',
    description:
      'Scenariotests voor auth (401/403), de sync-API en lees-endpoints. Draai tegen `npm run dev` met `npm run test:api` ' +
      '(maakt een lokale dev-sessie, geeft het token mee als sessionToken en ruimt daarna op). ' +
      'Elke run gebruikt eigen ids en tijdstempels, dus herhalen kan zonder de dev-database te resetten.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  item: items,
};

const environment = {
  name: 'local',
  values: [{ key: 'baseUrl', value: 'http://localhost:5180', type: 'default', enabled: true }],
};

writeFileSync(
  here('./collections/krachttracker-api.postman_collection.json'),
  `${JSON.stringify(collection, null, 2)}\n`,
);
writeFileSync(
  here('./environments/local.postman_environment.json'),
  `${JSON.stringify(environment, null, 2)}\n`,
);
console.warn(`${items.length} requests geschreven`);
