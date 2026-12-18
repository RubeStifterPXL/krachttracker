import {
  calculateBatch,
  formatDecimal,
  formatFixed,
  parseDecimal,
  type FormulaRow,
} from '@fit/core';
import { useState } from 'react';
import { useLive } from '../data/app-data';
import { saveFormula, tombstone } from './body';
import { useSaver } from './BodyScreen';

/**
 * Supplement-batchcalculator (fase 5): opgeslagen formules (gram per portie), gewenst
 * totaalgewicht → porties = afgerond(totaal / portie), min. 1, en gram per ingrediënt op
 * 1 decimaal (0,1 g-weegschaal). Rekenen gebeurt in /core (calculateBatch).
 */
type Draft = { id: string | null; name: string; ingredients: { name: string; grams: string }[] };
const emptyDraft = (): Draft => ({ id: null, name: '', ingredients: [{ name: '', grams: '' }] });

export function BatchScreen({ onBack }: { onBack: () => void }) {
  const formulas = useLive((db) => db.table<FormulaRow, string>('formulas').toArray(), []);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [total, setTotal] = useState('300');
  const [draft, setDraft] = useState<Draft | null>(null);
  const { save, error, busy } = useSaver();

  if (!formulas) return <main className="auth" aria-busy="true" />;
  const list = formulas
    .filter((f) => f.deletedAt === null)
    .sort((a, b) => a.name.localeCompare(b.name));
  const chosen = list.find((f) => f.id === chosenId) ?? list[0];
  const totalG = parseDecimal(total);
  const result = chosen && totalG !== null ? calculateBatch(chosen.ingredients, totalG) : null;

  if (draft) {
    return (
      <FormulaEditor
        draft={draft}
        setDraft={setDraft}
        busy={busy}
        error={error}
        onCancel={() => setDraft(null)}
        onSave={() =>
          void save((stamp, newId) => saveFormula({ formulas, ...draft, now: stamp, newId })).then(
            (ok) => ok && setDraft(null),
          )
        }
      />
    );
  }

  return (
    <main className="auth">
      <button className="link" onClick={onBack}>
        ← Terug
      </button>
      <h1>Supplementen</h1>

      {list.length === 0 ? (
        <p className="muted">Nog geen formules. Maak er een aan.</p>
      ) : (
        <section className="card">
          <div className="choices wrap" role="group" aria-label="Formule">
            {list.map((f) => (
              <button
                key={f.id}
                className={`small ${chosen?.id === f.id ? 'chosen' : ''}`}
                aria-pressed={chosen?.id === f.id}
                onClick={() => setChosenId(f.id)}
              >
                {f.name}
              </button>
            ))}
          </div>
          <label>
            Gewenst totaal (g)
            <input inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} />
          </label>
          {result && !result.ok && (
            <p className="error small" role="alert">
              {result.issues.map((i) => i.message).join(' ')}
            </p>
          )}
          {totalG === null && <p className="error small">Vul een totaal in grammen in.</p>}
          {result?.ok && (
            <>
              <p>
                <strong>{result.value.servings} porties</strong> van{' '}
                {formatFixed(result.value.servingG, 1)} g · totaal{' '}
                <strong>{formatFixed(result.value.totalG, 1)} g</strong>
              </p>
              <table className="table">
                <tbody>
                  {result.value.ingredients.map((i) => (
                    <tr key={i.name}>
                      <td>{i.name}</td>
                      <td className="num">
                        <strong>{formatFixed(i.grams, 1)} g</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {chosen && (
            <div className="row">
              <button
                className="small"
                onClick={() =>
                  setDraft({
                    id: chosen.id,
                    name: chosen.name,
                    ingredients: chosen.ingredients.map((i) => ({
                      name: i.name,
                      grams: formatDecimal(i.gramsPerServing, 2),
                    })),
                  })
                }
              >
                Aanpassen
              </button>
              <button
                className="small danger"
                onClick={() => {
                  if (confirm(`Formule "${chosen.name}" verwijderen?`)) {
                    void save((stamp) => [tombstone('formulas', chosen, stamp)]);
                  }
                }}
              >
                Verwijderen
              </button>
            </div>
          )}
          {error && (
            <p className="error small" role="alert">
              {error}
            </p>
          )}
        </section>
      )}

      <button className="secondary" onClick={() => setDraft(emptyDraft())}>
        Nieuwe formule
      </button>
    </main>
  );
}

function FormulaEditor(props: {
  draft: Draft;
  setDraft: (d: Draft) => void;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: () => void;
}) {
  const { draft, setDraft } = props;
  const setIng = (i: number, patch: Partial<Draft['ingredients'][number]>) =>
    setDraft({
      ...draft,
      ingredients: draft.ingredients.map((x, j) => (j === i ? { ...x, ...patch } : x)),
    });
  return (
    <main className="auth">
      <button className="link" onClick={props.onCancel}>
        ← Annuleren
      </button>
      <h1>{draft.id ? 'Formule aanpassen' : 'Nieuwe formule'}</h1>
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          props.onSave();
        }}
      >
        <label>
          Naam
          <input
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
        </label>
        <p className="muted small">Gram per portie per ingrediënt.</p>
        {draft.ingredients.map((ing, i) => (
          <div key={i} className="ingredient">
            <input
              aria-label={`Ingrediënt ${i + 1}`}
              placeholder="ingrediënt"
              value={ing.name}
              onChange={(e) => setIng(i, { name: e.target.value })}
            />
            <input
              aria-label={`Gram per portie ${i + 1}`}
              inputMode="decimal"
              placeholder="g"
              value={ing.grams}
              onChange={(e) => setIng(i, { grams: e.target.value })}
            />
          </div>
        ))}
        <button
          type="button"
          className="small"
          onClick={() =>
            setDraft({ ...draft, ingredients: [...draft.ingredients, { name: '', grams: '' }] })
          }
        >
          + Ingrediënt
        </button>
        <button className="primary" disabled={props.busy}>
          Opslaan
        </button>
        {props.error && (
          <p className="error small" role="alert">
            {props.error}
          </p>
        )}
      </form>
    </main>
  );
}
