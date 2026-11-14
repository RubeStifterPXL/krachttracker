/** Rep-range, inclusief: min ≤ reps ≤ max valt "binnen de range". */
export interface RepRange {
  readonly min: number;
  readonly max: number;
}

export interface ExerciseConfig {
  readonly id: string;
  /** Stap voor gewichtsverhoging/-verlaging en voor de +/–-knoppen. */
  readonly incrementKg: number;
  readonly setCount: number;
  /** Standaardrange voor alle sets. */
  readonly defaultRange: RepRange;
  /** Toggle "zelfde range voor alle sets". Staat hij aan, dan wordt `setRanges` genegeerd. */
  readonly sameRangeForAllSets: boolean;
  /** Optionele eigen range per setnummer (1-based). */
  readonly setRanges?: Readonly<Record<number, RepRange>>;
  /** Startgewicht als er nog geen historie is. Zonder: doel = null (gebruiker kiest). */
  readonly startWeightKg?: number | null;
  readonly primaryMuscles: readonly string[];
  readonly secondaryMuscles: readonly string[];
}

/**
 * Eén gelogde set. Dit zijn FEITEN; alles over progressie wordt hieruit afgeleid.
 * `range` is een snapshot van de rep-range die gold toen de sessie startte.
 */
export interface LoggedSet {
  /** Client-UUID; maakt sync idempotent. */
  readonly id: string;
  readonly sessionId: string;
  /** ISO-8601 in UTC. */
  readonly sessionStartedAt: string;
  readonly exerciseId: string;
  /**
   * 1-based. Opwarmsets en werksets hebben elk hun EIGEN nummering
   * (opwarmset 1 = "W1", werkset 1 = "S1"); ze botsen dus niet.
   */
  readonly setNumber: number;
  /**
   * Opwarmset: wordt bewaard en getoond in de historie, maar telt NIET mee voor
   * progressie, PR's of weekvolume.
   */
  readonly isWarmup: boolean;
  readonly weightKg: number;
  readonly reps: number;
  readonly rir: number | null;
  readonly note: string | null;
  readonly range: RepRange;
  /** ISO-8601 in UTC; last-write-wins bij dezelfde id. */
  readonly updatedAt: string;
  /** Tombstone: gezet = verwijderd. Telt nergens meer mee, maar blijft om te syncen. */
  readonly deletedAt: string | null;
}

export interface ValidationIssue {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };
