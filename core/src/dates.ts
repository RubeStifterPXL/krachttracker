/** Kalenderdatum als 'YYYY-MM-DD' (geen tijd, geen tijdzone). */
export type LocalDate = string;

export const APP_TIME_ZONE = 'Europe/Brussels';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** UTC-tijdstip → lokale kalenderdatum in `timeZone` (standaard Europe/Brussels). */
export function toLocalDate(isoUtc: string, timeZone: string = APP_TIME_ZONE): LocalDate {
  const t = Date.parse(isoUtc);
  if (Number.isNaN(t)) throw new RangeError(`Ongeldig tijdstip: ${isoUtc}`);
  return formatterFor(timeZone).format(t);
}

function toUtcMs(date: LocalDate): number {
  const m = DATE_RE.exec(date);
  if (!m) throw new RangeError(`Ongeldige datum: ${date}`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    throw new RangeError(`Ongeldige datum: ${date}`);
  }
  return ms;
}

function fromUtcMs(ms: number): LocalDate {
  return new Date(ms).toISOString().slice(0, 10);
}

export function isValidLocalDate(date: string): boolean {
  try {
    toUtcMs(date);
    return true;
  } catch {
    return false;
  }
}

export function addDays(date: LocalDate, days: number): LocalDate {
  return fromUtcMs(toUtcMs(date) + days * DAY_MS);
}

/** Aantal dagen van `from` tot `to` (positief als `to` later is). */
export function diffDays(from: LocalDate, to: LocalDate): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
}

/** ISO-week (ma–zo) van een kalenderdatum, als 'YYYY-Www'. */
export function isoWeekOf(date: LocalDate): string {
  const d = new Date(toUtcMs(date));
  const dow = d.getUTCDay() || 7; // ma=1 … zo=7
  d.setUTCDate(d.getUTCDate() + 4 - dow); // donderdag van dezelfde week
  const isoYear = d.getUTCFullYear();
  const week = Math.ceil(((d.getTime() - Date.UTC(isoYear, 0, 1)) / DAY_MS + 1) / 7);
  return `${isoYear}-W${String(week).padStart(2, '0')}`;
}

/** Maandag t/m zondag van een ISO-week. */
export function isoWeekRange(week: string): { start: LocalDate; end: LocalDate } {
  const m = /^(\d{4})-W(\d{2})$/.exec(week);
  if (!m) throw new RangeError(`Ongeldige ISO-week: ${week}`);
  const year = Number(m[1]);
  const w = Number(m[2]);
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const mondayW1 = Date.UTC(year, 0, 4) - ((jan4.getUTCDay() || 7) - 1) * DAY_MS;
  const start = fromUtcMs(mondayW1 + (w - 1) * 7 * DAY_MS);
  if (w < 1 || isoWeekOf(start) !== week) throw new RangeError(`Ongeldige ISO-week: ${week}`);
  return { start, end: addDays(start, 6) };
}
