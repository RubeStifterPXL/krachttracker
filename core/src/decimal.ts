const DECIMAL_RE = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/;

/**
 * Parseert gebruikersinvoer met komma óf punt als decimaalteken.
 * Duizendtalscheiding wordt NIET ondersteund ("1.234,5" → null), om "1.5" vs "1,5"
 * nooit verkeerd te interpreteren. Lege invoer → null.
 */
export function parseDecimal(input: string): number | null {
  const s = input.trim().replace(/\s+/g, '');
  if (s === '' || !DECIMAL_RE.test(s)) return null;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/** Formatteert met komma, zonder overbodige nullen: 32.5 → "32,5", 32 → "32". */
export function formatDecimal(value: number, maxDecimals = 2): string {
  const fixed = value.toFixed(maxDecimals);
  const trimmed = fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
  return trimmed.replace('.', ',');
}

/** Vast aantal decimalen, bv. voor de batchcalculator (0,1 g-weegschaal). */
export function formatFixed(value: number, decimals: number): string {
  return value.toFixed(decimals).replace('.', ',');
}
