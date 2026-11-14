import { canonicalHistory, workingSets } from './history';
import { normalizeKg, sameKg } from './number';
import type { ExerciseConfig, LoggedSet, RepRange } from './types';

/** Aantal sessies op het huidige gewicht waarover missers geteld worden. */
export const MISS_WINDOW_SESSIONS = 3;
/** Aantal missers binnen het venster dat tot een verlaging leidt. */
export const MISSES_TO_DECREASE = 2;

export type TargetReason =
  /** Geen historie en geen startgewicht: de gebruiker kiest zelf. */
  | 'no-history'
  /** Geen historie, wel een startgewicht in de oefening. */
  | 'start-weight'
  /** Laatste sessie: reps > rep_max. */
  | 'increase'
  /** Laatste sessie binnen de range, of te weinig missers voor een verlaging. */
  | 'hold'
  /** Minstens 2 missers in de laatste 3 sessies op dit gewicht. */
  | 'decrease';

export interface SetTarget {
  readonly setNumber: number;
  /** null = nog geen doel bekend. */
  readonly targetWeightKg: number | null;
  /** Range die geldt voor de VOLGENDE sessie (en als snapshot bij de set bewaard wordt). */
  readonly range: RepRange;
  /** Missers die meetellen als de volgende sessie op het doelgewicht en in deze range is. */
  readonly recentMisses: number;
  readonly reason: TargetReason;
}

export function sameRange(a: RepRange, b: RepRange): boolean {
  return a.min === b.min && a.max === b.max;
}

/** De range die nu voor een setnummer is ingesteld (eigen range of de standaardrange). */
export function activeRange(config: ExerciseConfig, setNumber: number): RepRange {
  if (!config.sameRangeForAllSets) {
    const own = config.setRanges?.[setNumber];
    if (own) return own;
  }
  return config.defaultRange;
}

/**
 * Double progression voor één setnummer van één oefening — PURE functie over de historie.
 *
 * Regels (geteld in gelogde sessies, niet in weken):
 *  - reps > rep_max            → doel = gelogd gewicht + increment
 *  - rep_min ≤ reps ≤ rep_max  → doel = gelogd gewicht
 *  - ≥ 2 keer reps < rep_min in de laatste 3 sessies op hetzelfde gewicht én dezelfde range
 *                              → doel = gelogd gewicht − increment
 *  - De misser-teller begint opnieuw bij elke gewichtswijziging (gelogd gewicht anders dan
 *    de vorige sessie, of een verhoging/verlaging door de regels) en bij een andere range.
 *  - Elke sessie wordt beoordeeld met haar eigen range-snapshot; een nieuwe range geldt
 *    dus pas vanaf de volgende sessie.
 *  - Gerekend wordt met het ECHT gelogde gewicht, niet met het doel van toen.
 *
 * `slotHistory` moet canoniek zijn (zie `canonicalHistory`) en alleen sets van deze
 * oefening en dit setnummer bevatten.
 */
function targetForSlot(
  config: ExerciseConfig,
  setNumber: number,
  slotHistory: readonly LoggedSet[],
): SetTarget {
  const range = activeRange(config, setNumber);
  const start = config.startWeightKg ?? null;

  if (slotHistory.length === 0) {
    return {
      setNumber,
      targetWeightKg: start === null ? null : normalizeKg(start),
      range,
      recentMisses: 0,
      reason: start === null ? 'no-history' : 'start-weight',
    };
  }

  // true = misser. Bevat alleen opeenvolgende sessies op hetzelfde gewicht en dezelfde range.
  let window: boolean[] = [];
  let prev: LoggedSet | null = null;
  let target = 0;
  let reason: TargetReason = 'hold';

  for (const s of slotHistory) {
    if (prev && (!sameKg(s.weightKg, prev.weightKg) || !sameRange(s.range, prev.range))) {
      window = [];
    }

    if (s.reps > s.range.max) {
      target = s.weightKg + config.incrementKg;
      reason = 'increase';
      window = [];
    } else {
      window.push(s.reps < s.range.min);
      if (window.length > MISS_WINDOW_SESSIONS) window.shift();

      if (window.filter(Boolean).length >= MISSES_TO_DECREASE) {
        target = Math.max(0, s.weightKg - config.incrementKg);
        reason = 'decrease';
        window = [];
      } else {
        target = s.weightKg;
        reason = 'hold';
      }
    }
    prev = s;
  }

  // Range gewijzigd sinds de laatste sessie → teller begint opnieuw.
  const rangeChanged = prev !== null && !sameRange(prev.range, range);

  return {
    setNumber,
    targetWeightKg: normalizeKg(target),
    range,
    recentMisses: rangeChanged ? 0 : window.filter(Boolean).length,
    reason,
  };
}

/**
 * Doelen voor de volgende sessie van een oefening: één per setnummer (1…setCount).
 *
 * `history` mag álle gelogde sets zijn, in willekeurige volgorde en met dubbels;
 * opwarmsets worden genegeerd (een sessie met alleen opwarmsets telt dus niet als sessie);
 * sets van andere oefeningen worden genegeerd. Progressie is per oefening globaal:
 * in welk sjabloon een sessie viel, speelt geen rol.
 */
export function nextTargets(config: ExerciseConfig, history: Iterable<LoggedSet>): SetTarget[] {
  const own: LoggedSet[] = [];
  for (const s of history) if (s.exerciseId === config.id) own.push(s);
  const canonical = workingSets(canonicalHistory(own));

  const targets: SetTarget[] = [];
  for (let n = 1; n <= config.setCount; n++) {
    const slot = canonical.filter((s) => s.setNumber === n);
    targets.push(targetForSlot(config, n, slot));
  }
  return targets;
}
