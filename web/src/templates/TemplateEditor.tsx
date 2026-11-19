import {
  formatDecimal,
  searchExercises,
  type ExerciseRow,
  type TemplateDayRow,
  type TemplateRow,
} from '@fit/core';
import { useState } from 'react';
import { saveRows, stampNow, useLive } from '../data/app-data';
import { addExercise, createDay, daysUsing, removeExercise, setExerciseSets } from './editor';

/**
 * Minimale sjablooneditor (fase 4a): dag aanmaken, oefeningen toevoegen (zoeken op naam of
 * alias), per oefening sets + één rep-range. Sets/range gelden in ALLE sjablonen.
 * Niet in 4a: herschikken, verwijderen, range per set, startgewicht (dat is 4b).
 */
const liveRows = <T extends { deletedAt: string | null }>(rows: T[]) =>
  rows.filter((r) => r.deletedAt === null);

export function TemplateEditor({ onBack }: { onBack: () => void }) {
  const templates = useLive((db) => db.table<TemplateRow, string>('templates').toArray(), []);
  const days = useLive((db) => db.table<TemplateDayRow, string>('templateDays').toArray(), []);
  const exercises = useLive((db) => db.table<ExerciseRow, string>('exercises').toArray(), []);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (!templates || !days || !exercises) return <main className="auth" aria-busy="true" />;
  const liveDays = liveRows(days).sort((a, b) => a.position - b.position);
  const day = liveDays.find((d) => d.id === openDay);

  if (day) {
    return (
      <DayEditor
        day={day}
        allDays={days}
        exercises={liveRows(exercises)}
        onBack={() => setOpenDay(null)}
      />
    );
  }

  return (
    <main className="auth">
      <button className="link" onClick={onBack}>
        ← Terug
      </button>
      <h1>Sjablonen</h1>
      {liveDays.length === 0 && <p className="muted">Nog geen sjabloondagen. Maak er een aan.</p>}
      <ul className="list">
        {liveDays.map((d) => (
          <li key={d.id}>
            <button className="secondary" onClick={() => setOpenDay(d.id)}>
              {d.name} <span className="muted small">· {d.exerciseIds.length} oefeningen</span>
            </button>
          </li>
        ))}
      </ul>
      <section className="card">
        <h2>Nieuwe dag</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void (async () => {
              const r = createDay({
                templates,
                days,
                name: newName,
                now: await stampNow(),
                newId: () => crypto.randomUUID(),
              });
              if (!r.ok) return setError(r.message);
              setError(null);
              await saveRows(r.entries);
              setNewName('');
              setOpenDay(r.entries.at(-1)?.row.id ?? null);
            })();
          }}
        >
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Naam, bv. Upper A"
            maxLength={100}
            aria-label="Naam van de dag"
          />
          <button className="primary" disabled={newName.trim() === ''}>
            Dag aanmaken
          </button>
        </form>
        {error && <p className="error">{error}</p>}
      </section>
    </main>
  );
}

function DayEditor(props: {
  day: TemplateDayRow;
  allDays: TemplateDayRow[];
  exercises: ExerciseRow[];
  onBack: () => void;
}) {
  const { day, allDays, exercises, onBack } = props;
  const [query, setQuery] = useState('');
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const results = query.trim()
    ? searchExercises(exercises, { query })
        .filter((e) => !day.exerciseIds.includes(e.id))
        .slice(0, 8)
    : [];

  return (
    <main className="auth">
      <button className="link" onClick={onBack}>
        ← Sjablonen
      </button>
      <h1>{day.name}</h1>
      {day.exerciseIds.length === 0 && <p className="muted">Nog geen oefeningen op deze dag.</p>}
      <ul className="list">
        {day.exerciseIds.map((id) => {
          const ex = byId.get(id);
          return ex ? (
            <ExerciseLine key={id} exercise={ex} day={day} allDays={allDays} />
          ) : (
            <li key={id} className="muted">
              Onbekende oefening
            </li>
          );
        })}
      </ul>

      <section className="card">
        <h2>Oefening toevoegen</h2>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Zoek, bv. bench, roeien, squat"
          aria-label="Zoek oefening"
          autoComplete="off"
        />
        <ul className="list">
          {results.map((e) => (
            <li key={e.id}>
              <button
                className="secondary"
                onClick={() =>
                  void (async () => {
                    const next = addExercise(day, e.id, await stampNow());
                    if (next) await saveRows([{ entity: 'templateDays', row: next }]);
                    setQuery('');
                  })()
                }
              >
                + {e.name}
              </button>
            </li>
          ))}
        </ul>
        {query.trim() !== '' && results.length === 0 && (
          <p className="muted small">Niets gevonden (eigen oefeningen aanmaken komt in 4b).</p>
        )}
      </section>
    </main>
  );
}

function Stepper(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
}) {
  const { label, value, min, max, onChange } = props;
  return (
    <div className="stepper" role="group" aria-label={label}>
      <span className="muted small">{label}</span>
      <button
        className="small"
        aria-label={`${label} min`}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        –
      </button>
      <strong aria-live="polite">{value}</strong>
      <button
        className="small"
        aria-label={`${label} plus`}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        +
      </button>
    </div>
  );
}

function ExerciseLine(props: {
  exercise: ExerciseRow;
  day: TemplateDayRow;
  allDays: TemplateDayRow[];
}) {
  const { exercise, day, allDays } = props;
  const [editing, setEditing] = useState(false);
  const [sets, setSets] = useState(exercise.setCount);
  const [min, setMin] = useState(exercise.defaultRange.min);
  const [max, setMax] = useState(exercise.defaultRange.max);
  const [step, setStep] = useState(exercise.incrementKg);
  const [error, setError] = useState<string | null>(null);
  const others = daysUsing(exercise.id, allDays).filter((d) => d.id !== day.id);

  return (
    <li className="column">
      <div className="row">
        <div>
          <strong>{exercise.name}</strong>
          <div className="muted small">
            {exercise.setCount} sets · {exercise.defaultRange.min}–{exercise.defaultRange.max} reps
            · stap {formatDecimal(exercise.incrementKg)} kg
          </div>
        </div>
        <button className="small" onClick={() => setEditing(!editing)}>
          {editing ? 'Sluiten' : 'Sets/range'}
        </button>
      </div>
      <button
        className="danger small"
        onClick={() => {
          if (
            !confirm(
              `${exercise.name} van ${day.name} verwijderen? De oefening en haar historie blijven bestaan.`,
            )
          )
            return;
          void (async () => {
            const next = removeExercise(day, exercise.id, await stampNow());
            if (next) await saveRows([{ entity: 'templateDays', row: next }]);
          })();
        }}
      >
        Van deze dag verwijderen
      </button>
      {editing && (
        <div className="card">
          <p className="warn small" role="note">
            Geldt voor {exercise.name} in ALLE sjablonen
            {others.length > 0 ? ` (ook ${others.map((d) => d.name).join(', ')})` : ''}.
          </p>
          <Stepper label="Sets" value={sets} min={1} max={10} onChange={setSets} />
          <Stepper label="Min. reps" value={min} min={1} max={max} onChange={setMin} />
          <Stepper label="Max. reps" value={max} min={min} max={50} onChange={setMax} />
          <StepChoice value={step} onChange={setStep} />
          <button
            className="primary"
            onClick={() =>
              void (async () => {
                const r = setExerciseSets(
                  exercise,
                  { setCount: sets, min, max, incrementKg: step },
                  await stampNow(),
                );
                if (!r.ok) return setError(r.issues[0]?.message ?? 'Ongeldig.');
                setError(null);
                await saveRows([{ entity: 'exercises', row: r.row }]);
                setEditing(false);
              })()
            }
          >
            Opslaan voor alle sjablonen
          </button>
          {error && <p className="error">{error}</p>}
        </div>
      )}
    </li>
  );
}

const STEPS = [1, 1.25, 2, 2.5, 5];

/** Stapgrootte voor de +/– op het logscherm én voor de progressie (verhogen/verlagen). */
function StepChoice({ value, onChange }: { value: number; onChange: (kg: number) => void }) {
  const options = STEPS.includes(value) ? STEPS : [...STEPS, value].sort((a, b) => a - b);
  return (
    <div role="radiogroup" aria-label="Stapgrootte">
      <span className="muted small">Stapgrootte (+/– en progressie)</span>
      <div className="choices">
        {options.map((kg) => (
          <button
            key={kg}
            role="radio"
            aria-checked={kg === value}
            className={kg === value ? 'primary small' : 'small'}
            onClick={() => onChange(kg)}
          >
            {formatDecimal(kg)} kg
          </button>
        ))}
      </div>
    </div>
  );
}
