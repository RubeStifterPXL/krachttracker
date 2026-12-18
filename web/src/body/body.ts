import {
  isValidLocalDate,
  parseDecimal,
  roundTo,
  type BodyweightRow,
  type FormulaRow,
  type MeasurementRow,
  type OutboxEntry,
  type OutboxRow,
  type PhaseRow,
  type PhaseType,
} from '@fit/core';

/**
 * Lichaam en supplementen (fase 5), puur: geeft de rijen terug die de UI via saveRows
 * opslaat. Eén gewicht per dag en één meting per dag en plek: opnieuw invullen VERVANGT
 * (zelfde id, nieuwere updatedAt), zodat dubbel tikken nooit dubbele metingen geeft.
 * Verwijderen = tombstone, zoals overal.
 */
export type Result = { ok: true; entries: OutboxEntry[] } | { ok: false; message: string };

const live = <T extends { deletedAt: string | null }>(rows: readonly T[]) =>
  rows.filter((r) => r.deletedAt === null);

const fail = (message: string): Result => ({ ok: false, message });

function number(input: string, what: string, min: number, max: number) {
  const n = parseDecimal(input);
  if (n === null) return { error: `${what}: vul een getal in (komma of punt).` };
  if (n < min || n > max) return { error: `${what}: tussen ${min} en ${max}.` };
  return { value: roundTo(n, 2) };
}

function checkDate(date: string, today: string): string | null {
  if (!isValidLocalDate(date)) return 'Ongeldige datum.';
  if (date > today) return 'Datum ligt in de toekomst.';
  return null;
}

export function logWeight(input: {
  rows: readonly BodyweightRow[];
  date: string;
  kg: string;
  today: string;
  now: string;
  newId: () => string;
}): Result {
  const bad = checkDate(input.date, input.today);
  if (bad) return fail(bad);
  const kg = number(input.kg, 'Gewicht', 20, 400);
  if ('error' in kg) return fail(kg.error as string);
  const existing = live(input.rows).find((r) => r.date === input.date);
  const row: BodyweightRow = {
    id: existing?.id ?? input.newId(),
    date: input.date,
    kg: kg.value,
    updatedAt: input.now,
    deletedAt: null,
  };
  return { ok: true, entries: [{ entity: 'bodyweight', row }] };
}

export function setPhase(input: {
  phases: readonly PhaseRow[];
  type: PhaseType;
  startDate: string;
  targetKg: string;
  today: string;
  now: string;
  newId: () => string;
}): Result {
  if (!isValidLocalDate(input.startDate)) return fail('Ongeldige startdatum.');
  let targetKg: number | null = null;
  if (input.targetKg.trim() !== '') {
    const t = number(input.targetKg, 'Doelgewicht', 20, 400);
    if ('error' in t) return fail(t.error as string);
    targetKg = t.value;
  }
  const existing = live(input.phases).find((p) => p.startDate === input.startDate);
  const row: PhaseRow = {
    id: existing?.id ?? input.newId(),
    type: input.type,
    startDate: input.startDate,
    targetKg,
    updatedAt: input.now,
    deletedAt: null,
  };
  return { ok: true, entries: [{ entity: 'phases', row }] };
}

/** Plek normaliseren: "Taille " en "taille" zijn dezelfde plek. */
export const normalizeSite = (site: string) => site.trim().replace(/\s+/g, ' ').toLowerCase();

export function logMeasurement(input: {
  rows: readonly MeasurementRow[];
  date: string;
  site: string;
  cm: string;
  today: string;
  now: string;
  newId: () => string;
}): Result {
  const bad = checkDate(input.date, input.today);
  if (bad) return fail(bad);
  const site = normalizeSite(input.site);
  if (!site) return fail('Kies of typ een plek (bv. taille).');
  if (site.length > 40) return fail('Plek: max. 40 tekens.');
  const cm = number(input.cm, 'Omtrek', 5, 300);
  if ('error' in cm) return fail(cm.error as string);
  const existing = live(input.rows).find((r) => r.date === input.date && r.site === site);
  const row: MeasurementRow = {
    id: existing?.id ?? input.newId(),
    date: input.date,
    site,
    cm: cm.value,
    updatedAt: input.now,
    deletedAt: null,
  };
  return { ok: true, entries: [{ entity: 'measurements', row }] };
}

/** Plekken die al gebruikt zijn, plus de standaardlijst (uitbreidbaar door gewoon te typen). */
export const DEFAULT_SITES = [
  'taille',
  'borst',
  'arm links',
  'arm rechts',
  'dij links',
  'dij rechts',
];

export function knownSites(rows: readonly MeasurementRow[]): string[] {
  return [...new Set([...DEFAULT_SITES, ...live(rows).map((r) => r.site)])];
}

export function saveFormula(input: {
  formulas: readonly FormulaRow[];
  id: string | null;
  name: string;
  ingredients: readonly { name: string; grams: string }[];
  now: string;
  newId: () => string;
}): Result {
  const name = input.name.trim();
  if (!name) return fail('Geef de formule een naam.');
  if (name.length > 100) return fail('Naam: max. 100 tekens.');
  const clash = live(input.formulas).find(
    (f) => f.id !== input.id && f.name.trim().toLowerCase() === name.toLowerCase(),
  );
  if (clash) return fail(`Er bestaat al een formule "${clash.name}".`);
  const filled = input.ingredients.filter((i) => i.name.trim() !== '' || i.grams.trim() !== '');
  if (filled.length === 0) return fail('Voeg minstens één ingrediënt toe.');
  if (filled.length > 30) return fail('Max. 30 ingrediënten.');
  const ingredients: FormulaRow['ingredients'] = [];
  for (const [i, ing] of filled.entries()) {
    const n = ing.name.trim();
    if (!n) return fail(`Ingrediënt ${i + 1}: naam ontbreekt.`);
    const g = number(ing.grams, n, 0.01, 1000);
    if ('error' in g) return fail(g.error as string);
    ingredients.push({ name: n, gramsPerServing: g.value });
  }
  const row: FormulaRow = {
    id: input.id ?? input.newId(),
    name,
    ingredients,
    updatedAt: input.now,
    deletedAt: null,
  };
  return { ok: true, entries: [{ entity: 'formulas', row }] };
}

/** Verwijderen = tombstone (de rij blijft bestaan, zodat de sync het kan doorgeven). */
export function tombstone<E extends OutboxEntry['entity']>(
  entity: E,
  row: OutboxRow,
  now: string,
): OutboxEntry {
  return { entity, row: { ...row, updatedAt: now, deletedAt: now } };
}
