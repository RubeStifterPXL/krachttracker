import { roundTo } from './number';
import type { Result, ValidationIssue } from './types';

export interface Ingredient {
  readonly name: string;
  readonly gramsPerServing: number;
}

export interface BatchResult {
  /** Portiegewicht = som van de ingrediënten. */
  readonly servingG: number;
  /** ROUND(totaal / portie), minimum 1. */
  readonly servings: number;
  /** Werkelijk totaalgewicht = porties × portiegewicht. */
  readonly totalG: number;
  /** Af te wegen gram per ingrediënt, op 1 decimaal (0,1 g-weegschaal). */
  readonly ingredients: readonly { readonly name: string; readonly grams: number }[];
}

/**
 * Supplement-batchcalculator: hoeveel van elk ingrediënt voor een mengeling van
 * ongeveer `targetTotalG` gram, afgerond op een geheel aantal porties.
 */
export function calculateBatch(
  ingredients: readonly Ingredient[],
  targetTotalG: number,
): Result<BatchResult> {
  const issues: ValidationIssue[] = [];
  if (ingredients.length === 0) {
    issues.push({
      path: 'ingredients',
      code: 'ingredients_required',
      message: 'Een formule heeft minstens 1 ingrediënt nodig.',
    });
  }
  ingredients.forEach((ing, i) => {
    if (!Number.isFinite(ing.gramsPerServing) || ing.gramsPerServing <= 0) {
      issues.push({
        path: `ingredients[${i}].gramsPerServing`,
        code: 'grams_invalid',
        message: 'Gram per portie moet groter dan 0 zijn.',
      });
    }
  });
  if (!Number.isFinite(targetTotalG) || targetTotalG <= 0) {
    issues.push({
      path: 'targetTotalG',
      code: 'total_invalid',
      message: 'Het gewenste totaalgewicht moet groter dan 0 zijn.',
    });
  }
  if (issues.length > 0) return { ok: false, issues };

  // 3 decimalen is ruim genoeg voor de som en haalt float-ruis weg (10 + 3.2 + 2.5 + 1.8).
  const servingG = roundTo(
    ingredients.reduce((sum, ing) => sum + ing.gramsPerServing, 0),
    3,
  );
  const servings = Math.max(1, Math.round(targetTotalG / servingG));

  return {
    ok: true,
    value: {
      servingG,
      servings,
      totalG: roundTo(servingG * servings, 3),
      ingredients: ingredients.map((ing) => ({
        name: ing.name,
        grams: roundTo(ing.gramsPerServing * servings, 1),
      })),
    },
  };
}
