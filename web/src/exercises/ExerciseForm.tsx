import type { ExerciseRow, RepRange, TemplateDayRow } from '@fit/core';
import { useState } from 'react';
import { saveRows, stampNow } from '../data/app-data';
import { daysUsing } from '../templates/editor';
import { StepChoice, Stepper } from '../ui/controls';
import {
  buildExercise,
  deleteExercise,
  draftFrom,
  knownMuscles,
  MAX_SETS,
  rangeOf,
  type ExerciseDraft,
} from './exercise-form';

/**
 * Oefening aanmaken of bewerken (fase 4b). Alles hier hoort bij de oefening en geldt in
 * ALLE sjablonen; een gewijzigde range geldt vanaf de volgende sessie.
 */
export function ExerciseForm(props: {
  exercise: ExerciseRow | null;
  initialName?: string;
  all: readonly ExerciseRow[];
  days: readonly TemplateDayRow[];
  onDone: (saved: ExerciseRow | null) => void;
}) {
  const { exercise, all, days } = props;
  const [d, setD] = useState<ExerciseDraft>(() => draftFrom(exercise, props.initialName ?? ''));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newMuscle, setNewMuscle] = useState('');
  const set = (patch: Partial<ExerciseDraft>) => setD((prev) => ({ ...prev, ...patch }));
  const used = exercise ? daysUsing(exercise.id, days) : [];
  const muscles = [...new Set([...knownMuscles(all), ...d.primary, ...d.secondary])].sort((a, b) =>
    a.localeCompare(b),
  );

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (e) {
      setError(
        `Niet opgeslagen: ${e instanceof Error ? `${e.name}: ${e.message}` : 'onbekende fout'}`,
      );
    } finally {
      setBusy(false);
    }
  }

  const setRangeOf = (n: number, range: RepRange) =>
    set({ setRanges: { ...d.setRanges, [String(n)]: range } });

  const toggleMuscle = (m: string, kind: 'primary' | 'secondary') => {
    const list = d[kind];
    const other = kind === 'primary' ? 'secondary' : 'primary';
    set({
      [kind]: list.includes(m) ? list.filter((x) => x !== m) : [...list, m],
      [other]: d[other].filter((x) => x !== m),
    } as Partial<ExerciseDraft>);
  };

  return (
    <main className="auth">
      <button className="link" onClick={() => props.onDone(null)}>
        ← Annuleren
      </button>
      <h1>{exercise ? 'Oefening bewerken' : 'Nieuwe oefening'}</h1>
      <p className="warn small" role="note">
        Geldt in ALLE sjablonen
        {used.length > 0 ? ` (nu op: ${used.map((x) => x.name).join(', ')})` : ''}. Een nieuwe range
        geldt vanaf de volgende sessie.
      </p>

      <section className="card">
        <label>
          Naam (Engels, materiaal tussen haakjes)
          <input
            value={d.name}
            maxLength={100}
            placeholder="bv. Hip thrust (machine)"
            onChange={(e) => set({ name: e.target.value })}
          />
        </label>
        <StepChoice value={d.incrementKg} onChange={(incrementKg) => set({ incrementKg })} />
        <label>
          Startgewicht kg (optioneel, voor de eerste sessie)
          <input
            inputMode="decimal"
            value={d.startWeight}
            onChange={(e) => set({ startWeight: e.target.value })}
          />
        </label>
      </section>

      <section className="card">
        <h2>Sets en rep-range</h2>
        <Stepper
          label="Sets"
          value={d.setCount}
          min={1}
          max={MAX_SETS}
          onChange={(setCount) => set({ setCount })}
        />
        <label className="toggle">
          <input
            type="checkbox"
            checked={d.sameRange}
            onChange={(e) => set({ sameRange: e.target.checked })}
          />
          Zelfde range voor alle sets
        </label>
        {d.sameRange ? (
          <RangeEditor
            label="Alle sets"
            range={d.defaultRange}
            onChange={(defaultRange) => set({ defaultRange })}
          />
        ) : (
          Array.from({ length: d.setCount }, (_, i) => i + 1).map((n) => (
            <RangeEditor
              key={n}
              label={`S${n}`}
              range={rangeOf(d, n)}
              onChange={(r) => setRangeOf(n, r)}
            />
          ))
        )}
      </section>

      <section className="card">
        <h2>Spiergroepen</h2>
        <p className="muted small">Primair telt 1 harde set, secundair 0,5.</p>
        {(['primary', 'secondary'] as const).map((kind) => (
          <div key={kind}>
            <span className="small">{kind === 'primary' ? 'Primair' : 'Secundair'}</span>
            <div className="choices wrap">
              {muscles.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`small ${d[kind].includes(m) ? 'chosen' : ''}`}
                  aria-pressed={d[kind].includes(m)}
                  onClick={() => toggleMuscle(m, kind)}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        ))}
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            const m = newMuscle.trim().toLowerCase();
            if (!m || m.length > 40) return;
            set({ primary: d.primary.includes(m) ? d.primary : [...d.primary, m] });
            setNewMuscle('');
          }}
        >
          <input
            placeholder="andere spiergroep"
            aria-label="Andere spiergroep"
            value={newMuscle}
            onChange={(e) => setNewMuscle(e.target.value)}
          />
          <button className="small">+ primair</button>
        </form>
      </section>

      <button
        className="primary"
        disabled={busy}
        onClick={() =>
          void run(async () => {
            const r = buildExercise({
              draft: d,
              existing: exercise,
              all,
              now: await stampNow(),
              newId: () => crypto.randomUUID(),
            });
            if (!r.ok) return setError(r.message);
            await saveRows([{ entity: 'exercises', row: r.row }]);
            props.onDone(r.row);
          })
        }
      >
        Opslaan
      </button>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {exercise && (
        <button
          className="danger small"
          disabled={busy}
          onClick={() => {
            if (
              !confirm(
                `${exercise.name} verwijderen? Ze verdwijnt uit alle sjablonen; je gelogde sets blijven bewaard.`,
              )
            )
              return;
            void run(async () => {
              await saveRows(deleteExercise(exercise, days, await stampNow()));
              props.onDone(null);
            });
          }}
        >
          Oefening verwijderen
        </button>
      )}
    </main>
  );
}

function RangeEditor(props: { label: string; range: RepRange; onChange: (r: RepRange) => void }) {
  const { range, onChange } = props;
  return (
    <div className="range-editor" role="group" aria-label={`Range ${props.label}`}>
      <strong className="small">{props.label}</strong>
      <Stepper
        label="Min."
        value={range.min}
        min={1}
        max={range.max}
        onChange={(min) => onChange({ ...range, min })}
      />
      <Stepper
        label="Max."
        value={range.max}
        min={range.min}
        max={50}
        onChange={(max) => onChange({ ...range, max })}
      />
    </div>
  );
}
