/** Rondt af op `decimals` decimalen zonder float-ruis (3.2 * 17 → 54.4). */
export function roundTo(value: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round((value + Math.sign(value) * Number.EPSILON) * f) / f;
}

/** Gewichten vergelijken op gram-niveau (31.25 + 1.25 === 32.5 ook na float-ruis). */
export function sameKg(a: number, b: number): boolean {
  return Math.round(a * 1000) === Math.round(b * 1000);
}

export function normalizeKg(value: number): number {
  return roundTo(value, 3);
}
