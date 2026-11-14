import { describe, expect, it } from 'vitest';
import { calculateBatch, formatFixed, type Ingredient } from '../src/index';

const preworkout: Ingredient[] = [
  { name: 'citrulline malaat', gramsPerServing: 10 },
  { name: 'beta-alanine', gramsPerServing: 3.2 },
  { name: 'taurine', gramsPerServing: 2.5 },
  { name: 'tyrosine', gramsPerServing: 1.8 },
];

function ok(ingredients: Ingredient[], total: number) {
  const r = calculateBatch(ingredients, total);
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.value;
}

describe('supplement-batchcalculator', () => {
  it('testgeval uit CLAUDE.md: doel 300 g → 17 porties, 297,5 g', () => {
    const batch = ok(preworkout, 300);
    expect(batch.servingG).toBe(17.5);
    expect(batch.servings).toBe(17); // 300 / 17,5 = 17,14 → ROUND → 17
    expect(batch.totalG).toBe(297.5);
    expect(batch.ingredients).toEqual([
      { name: 'citrulline malaat', grams: 170 },
      { name: 'beta-alanine', grams: 54.4 },
      { name: 'taurine', grams: 42.5 },
      { name: 'tyrosine', grams: 30.6 },
    ]);
    expect(batch.ingredients.map((i) => formatFixed(i.grams, 1))).toEqual([
      '170,0',
      '54,4',
      '42,5',
      '30,6',
    ]);
  });

  it('rondt af naar het dichtstbijzijnde gehele aantal porties (ook naar boven)', () => {
    expect(ok(preworkout, 310).servings).toBe(18); // 17,71 → 18
    expect(ok([{ name: 'x', gramsPerServing: 10 }], 25).servings).toBe(3); // 2,5 → 3
    expect(ok([{ name: 'x', gramsPerServing: 10 }], 24).servings).toBe(2);
  });

  it('minimum 1 portie', () => {
    const batch = ok(preworkout, 5); // 0,29 → 0 → minimum 1
    expect(batch.servings).toBe(1);
    expect(batch.totalG).toBe(17.5);
  });

  it('weigert ongeldige invoer', () => {
    expect(calculateBatch([], 300).ok).toBe(false);
    expect(calculateBatch(preworkout, 0).ok).toBe(false);
    expect(calculateBatch(preworkout, Number.NaN).ok).toBe(false);
    const r = calculateBatch([{ name: 'x', gramsPerServing: -1 }], 300);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues[0]?.code).toBe('grams_invalid');
  });
});
