/**
 * Oefeningen vinden op naam, deelstring of alias (NL + EN), hoofdletterongevoelig.
 * Gebruikt door de MCP-leestools (list_exercises, get_next_targets). Puur.
 *
 * De seed-namen zijn een mix van NL ("Bankdrukken (stang)") en EN ("Lat pulldown").
 * Aliassen hangen aan de VASTE seed-UUID's, zodat een hernoemde oefening vindbaar blijft.
 * Eigen oefeningen hebben geen aliassen; die zijn vindbaar op (een deel van) hun naam.
 */
export interface SearchableExercise {
  readonly id: string;
  readonly name: string;
  readonly primaryMuscles: readonly string[];
  readonly secondaryMuscles: readonly string[];
}

const SEED_ALIASES: Readonly<Record<string, readonly string[]>> = {
  // Bankdrukken (stang). Bewust GEEN alias 'bankdrukken': er zijn drie varianten, dus
  // die zoekterm geeft kandidaten terug (idem 'roeien').
  'c3cc5582-d983-4756-989d-6be611f6088b': ['bench', 'bench press', 'barbell bench press'],
  // Schuin bankdrukken (dumbbells)
  'a06f1dc9-6ccd-4e20-8289-3d3f0b7eabbb': [
    'incline bench press',
    'incline dumbbell press',
    'incline press',
    'schuin bankdrukken',
  ],
  // Bankdrukken (dumbbells)
  'd5ea7e59-597d-4d18-a110-2e2e81862dd4': [
    'dumbbell bench press',
    'db bench press',
    'dumbbell press',
  ],
  // Dips
  'd76c18ee-e68a-4ca9-8a6a-b372f9c42125': ['dip', 'chest dips'],
  // Cable fly
  '53360f85-42e6-48ca-81f7-ccd22b3a167d': ['cable flye', 'cable crossover', 'kabel fly'],
  // Overhead press (stang)
  '9a0275b3-1481-4a91-95a9-05ebb3a0ce82': [
    'ohp',
    'military press',
    'shoulder press',
    'schouderdrukken stang',
  ],
  // Schouderdrukken (dumbbells)
  '528627e3-6f6a-4eb7-b746-87abe4cfaa78': ['dumbbell shoulder press', 'seated dumbbell press'],
  // Lateral raise
  '421a8e44-9dc2-455b-8ffc-9b304e44de33': ['side raise', 'lateral raises', 'zijwaarts heffen'],
  // Reverse fly
  '4c6fe62f-eaef-4769-b6d3-096c3bd82162': ['rear delt fly', 'reverse flye'],
  // Face pull
  'ac883d19-8bd5-4917-92fd-c33626419177': ['face pulls'],
  // Optrekken
  'eac9230d-909b-44e4-ad1f-2b202c300553': [
    'pull up',
    'pull ups',
    'pullup',
    'pullups',
    'chin up',
    'chin ups',
  ],
  // Lat pulldown
  '1503d619-e5df-4580-9383-2ef4d52c36a3': ['latpulldown', 'lat pull down', 'pulldown'],
  // Roeien (stang)
  'fb7559e3-4ad7-4e98-af5b-d781d384f3a5': ['barbell row', 'bent over row'],
  // Cable row
  'ac1ffd7a-1bcb-4105-8cd3-10ffb30414ce': ['seated cable row', 'seated row', 'roeien kabel'],
  // Roeien (dumbbell)
  'ebdc8a9a-25b0-44ac-a87f-884bb9715c15': ['dumbbell row', 'one arm row'],
  // Curl (stang)
  'eff387b9-2a47-4c89-8c0d-3753eb990fad': ['barbell curl', 'biceps curl'],
  // Curl (dumbbells)
  '9bba4932-301f-4822-a570-cb8d74a8c5b2': ['dumbbell curl'],
  // Hammer curl
  '106b4127-89d0-4f35-9f55-900aa237bf03': ['hammer curls'],
  // Triceps pushdown
  'a5ed6131-b71d-468b-a539-b85645cab071': ['tricep pushdown', 'pushdown', 'cable pushdown'],
  // Triceps extension boven het hoofd
  'd080a539-66bb-4a62-b9b1-6ae5a9307ef7': [
    'overhead triceps extension',
    'overhead tricep extension',
  ],
  // Skull crusher
  'bb891807-cb79-43c2-92cc-1e9d62dedc58': ['skull crushers', 'lying triceps extension'],
  // Squat
  'cd46cef7-e551-4e01-8e54-715ed8c37ee1': ['back squat', 'barbell squat', 'kniebuiging'],
  // Leg press
  '7a0c63d0-6bde-49f9-b052-c13d21758f9f': ['beenpers'],
  // Bulgarian split squat
  'd9ba897c-9253-4c9a-ae73-f77039f55480': ['bss', 'split squat', 'bulgaarse split squat'],
  // Leg extension
  '763946e3-4961-4da8-8836-bf8aef7659ef': ['beenstrekken', 'quad extension'],
  // Roemeense deadlift
  '6ddbe903-a436-4472-ae4d-ec5b108c6fd8': ['rdl', 'romanian deadlift'],
  // Deadlift
  'c45d771e-0a93-4b47-a87f-e0448b54ed2a': ['conventional deadlift', 'barbell deadlift'],
  // Leg curl
  '67aecaed-48c8-4771-922f-33296798139d': ['hamstring curl', 'beenbuigen'],
  // Hip thrust
  '8cfef1c0-b270-4bd1-a955-be14e35f26c8': ['hip thrusts', 'glute bridge'],
  // Kuitheffen
  '76496299-8c26-4392-987d-ca7f6eda59de': ['calf raise', 'calf raises'],
  // Cable crunch
  'd5ca2577-b2d9-4164-a08c-98b1f31f96fc': ['kabel crunch'],
  // Hanging leg raise
  'fecc507e-0bb4-40d3-aca2-8e61866ffc42': ['hanging leg raises', 'leg raise'],
};

/** Kleine letters, zonder accenten; alles wat geen letter of cijfer is wordt één spatie. */
export function normalizeSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Eerdere namen (oorspronkelijke seed in 0002 en het Nederlandse voorstel van 2026-11-19)
 * blijven vindbaar als alias. Daardoor werken ook NL-zoektermen: "bankdrukken" en "roeien"
 * geven 3 kandidaten, "kniebuigen", "lattrekken", "optrekken" en "kuitheffen" één oefening.
 */
const PREVIOUS_SEED_NAMES: Readonly<Record<string, readonly string[]>> = {
  'c3cc5582-d983-4756-989d-6be611f6088b': ['Bankdrukken (stang)'],
  'd5ea7e59-597d-4d18-a110-2e2e81862dd4': ['Bankdrukken (dumbbells)', 'Bankdrukken (halters)'],
  'a06f1dc9-6ccd-4e20-8289-3d3f0b7eabbb': [
    'Schuin bankdrukken (dumbbells)',
    'Schuin bankdrukken (halters)',
  ],
  'd76c18ee-e68a-4ca9-8a6a-b372f9c42125': ['Dippen'],
  '53360f85-42e6-48ca-81f7-ccd22b3a167d': ['Borstvlinders (kabel)'],
  '9a0275b3-1481-4a91-95a9-05ebb3a0ce82': ['Overhead press (stang)', 'Schouderdrukken (stang)'],
  '528627e3-6f6a-4eb7-b746-87abe4cfaa78': [
    'Schouderdrukken (dumbbells)',
    'Schouderdrukken (halters)',
  ],
  '421a8e44-9dc2-455b-8ffc-9b304e44de33': ['Lateral raise', 'Zijwaarts heffen (halters)'],
  '4c6fe62f-eaef-4769-b6d3-096c3bd82162': ['Omgekeerde vlinders'],
  'ac883d19-8bd5-4917-92fd-c33626419177': ['Face pull', 'Gezichtstrekken (kabel)'],
  'eac9230d-909b-44e4-ad1f-2b202c300553': ['Optrekken'],
  '1503d619-e5df-4580-9383-2ef4d52c36a3': ['Lat pulldown', 'Lattrekken (kabel)'],
  'fb7559e3-4ad7-4e98-af5b-d781d384f3a5': ['Roeien (stang)'],
  'ac1ffd7a-1bcb-4105-8cd3-10ffb30414ce': ['Cable row', 'Roeien (kabel)'],
  'ebdc8a9a-25b0-44ac-a87f-884bb9715c15': ['Roeien (dumbbell)', 'Roeien (halter)'],
  'eff387b9-2a47-4c89-8c0d-3753eb990fad': ['Curl (stang)', 'Bicepscurl (stang)'],
  '9bba4932-301f-4822-a570-cb8d74a8c5b2': ['Curl (dumbbells)', 'Bicepscurl (halters)'],
  '106b4127-89d0-4f35-9f55-900aa237bf03': ['Hammer curl', 'Hamercurl (halters)'],
  'a5ed6131-b71d-468b-a539-b85645cab071': ['Triceps pushdown', 'Tricepsdrukken (kabel)'],
  'd080a539-66bb-4a62-b9b1-6ae5a9307ef7': [
    'Triceps extension boven het hoofd',
    'Tricepsstrekken boven het hoofd',
  ],
  'bb891807-cb79-43c2-92cc-1e9d62dedc58': ['Tricepsstrekken liggend'],
  'cd46cef7-e551-4e01-8e54-715ed8c37ee1': ['Squat', 'Kniebuigen (stang)'],
  '7a0c63d0-6bde-49f9-b052-c13d21758f9f': ['Beenpers'],
  'd9ba897c-9253-4c9a-ae73-f77039f55480': ['Bulgaarse splitsquat'],
  '763946e3-4961-4da8-8836-bf8aef7659ef': ['Beenstrekken'],
  '6ddbe903-a436-4472-ae4d-ec5b108c6fd8': ['Roemeense deadlift', 'Roemeens deadliften'],
  'c45d771e-0a93-4b47-a87f-e0448b54ed2a': ['Deadliften'],
  '67aecaed-48c8-4771-922f-33296798139d': ['Beenbuigen'],
  '8cfef1c0-b270-4bd1-a955-be14e35f26c8': ['Heupstoten'],
  '76496299-8c26-4392-987d-ca7f6eda59de': ['Kuitheffen'],
  'd5ca2577-b2d9-4164-a08c-98b1f31f96fc': ['Buikcrunch (kabel)'],
  'fecc507e-0bb4-40d3-aca2-8e61866ffc42': ['Hangend benen heffen'],
};

export function aliasesFor(id: string): readonly string[] {
  return [
    ...(SEED_ALIASES[id] ?? []),
    ...(PREVIOUS_SEED_NAMES[id] ?? []).map((n) => n.toLowerCase()),
  ];
}

const keysOf = (e: SearchableExercise) => [
  normalizeSearch(e.name),
  ...aliasesFor(e.id).map(normalizeSearch),
];

/** Deelstring van naam of alias, of alle woorden van de zoekterm in naam + aliassen. */
function partialMatch(e: SearchableExercise, q: string): boolean {
  const keys = keysOf(e);
  if (keys.some((k) => k.includes(q))) return true;
  const haystack = ` ${keys.join(' ')} `;
  return q.split(' ').every((word) => haystack.includes(word));
}

export type FindResult<E> =
  | { readonly kind: 'one'; readonly exercise: E }
  | { readonly kind: 'many'; readonly candidates: readonly E[] }
  | { readonly kind: 'none' };

const byName = <E extends SearchableExercise>(list: readonly E[]) =>
  [...list].sort((a, b) => a.name.localeCompare(b.name, 'nl'));

function result<E extends SearchableExercise>(matches: readonly E[]): FindResult<E> | null {
  const [first] = matches;
  if (matches.length === 1 && first) return { kind: 'one', exercise: first };
  if (matches.length > 1) return { kind: 'many', candidates: byName(matches) };
  return null;
}

/**
 * Eén oefening op id, exacte naam/alias, of deelstring. Meerdere treffers = kandidaten
 * (geen fout), zodat de vrager kan kiezen.
 */
export function findExercise<E extends SearchableExercise>(
  list: readonly E[],
  query: string,
): FindResult<E> {
  const raw = query.trim();
  const q = normalizeSearch(raw);
  if (!q) return { kind: 'none' };
  const byId = list.find((e) => e.id === raw);
  if (byId) return { kind: 'one', exercise: byId };
  return (
    result(list.filter((e) => keysOf(e).includes(q))) ??
    result(list.filter((e) => partialMatch(e, q))) ?? { kind: 'none' }
  );
}

/** Voor list_exercises: optioneel filter op zoekterm (naam/alias) en spiergroep. */
export function searchExercises<E extends SearchableExercise>(
  list: readonly E[],
  filter: { readonly query?: string; readonly muscle?: string },
): E[] {
  const q = normalizeSearch(filter.query ?? '');
  const muscle = normalizeSearch(filter.muscle ?? '');
  return byName(
    list.filter(
      (e) =>
        (!q || partialMatch(e, q)) &&
        (!muscle ||
          [...e.primaryMuscles, ...e.secondaryMuscles].some((m) => normalizeSearch(m) === muscle)),
    ),
  );
}

/** Seed-UUID's met aliassen (een test bewaakt dat ze in de seed-migratie bestaan). */
export const SEED_ALIAS_IDS: readonly string[] = Object.keys(SEED_ALIASES);
