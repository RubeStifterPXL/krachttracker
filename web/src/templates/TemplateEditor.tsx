import {
  formatDecimal,
  searchExercises,
  type ExerciseRow,
  type TemplateDayRow,
  type TemplateRow,
} from '@fit/core';
import { useState } from 'react';
import { saveRows, stampNow, useLive } from '../data/app-data';
import { ExerciseForm } from '../exercises/ExerciseForm';
import {
  addExercise,
  createDay,
  deleteDay,
  moveDay,
  moveExercise,
  removeExercise,
  renameDay,
} from './editor';

/**
 * Sjablooneditor (fase 4a + 4b): dagen aanmaken, hernoemen, verwijderen en herschikken;
 * oefeningen zoeken, toevoegen, herschikken en van een dag halen; een oefening bewerken of
 * een nieuwe maken opent de volledige oefening-editor (sets, range per set, startgewicht,
 * spiergroepen). Wat bij de oefening hoort, geldt in ALLE sjablonen.
 */
const liveRows = <T extends { deletedAt: string | null }>(rows: T[]) =>
  rows.filter((r) => r.deletedAt === null);

/** Opslaan met zichtbare fout (nooit stil). */
function useRun() {
  const [error, setError] = useState<string | null>(null);
  const run = (task: () => Promise<void>) =>
    void task().then(
      () => setError(null),
      (e: unknown) =>
        setError(
          `Niet opgeslagen: ${e instanceof Error ? `${e.name}: ${e.message}` : 'onbekende fout'}`,
        ),
    );
  return { run, error, setError };
}

export function TemplateEditor({ onBack }: { onBack: () => void }) {
  const templates = useLive((db) => db.table<TemplateRow, string>('templates').toArray(), []);
  const days = useLive((db) => db.table<TemplateDayRow, string>('templateDays').toArray(), []);
  const exercises = useLive((db) => db.table<ExerciseRow, string>('exercises').toArray(), []);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const { run, error, setError } = useRun();

  if (!templates || !days || !exercises) return <main className="auth" aria-busy="true" />;
  const liveDays = liveRows(days).sort((a, b) => a.position - b.position);
  const day = liveDays.find((d) => d.id === openDay);

  if (day) {
    return (
      <DayEditor day={day} allDays={days} exercises={exercises} onBack={() => setOpenDay(null)} />
    );
  }

  const move = (id: string, dir: -1 | 1) =>
    run(async () => {
      const changed = moveDay(days, id, dir, await stampNow());
      if (changed.length > 0)
        await saveRows(changed.map((row) => ({ entity: 'templateDays', row })));
    });

  return (
    <main className="auth">
      <button className="link" onClick={onBack}>
        ← Terug
      </button>
      <h1>Sjablonen</h1>
      {liveDays.length === 0 && <p className="muted">Nog geen sjabloondagen. Maak er een aan.</p>}
      <ul className="list">
        {liveDays.map((d, i) => (
          <li key={d.id}>
            <button className="secondary" onClick={() => setOpenDay(d.id)}>
              {d.name} <span className="muted small">· {d.exerciseIds.length} oefeningen</span>
            </button>
            <MoveButtons
              label={d.name}
              first={i === 0}
              last={i === liveDays.length - 1}
              onMove={(dir) => move(d.id, dir)}
            />
          </li>
        ))}
      </ul>
      <section className="card">
        <h2>Nieuwe dag</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const r = createDay({
                templates,
                days,
                name: newName,
                now: await stampNow(),
                newId: () => crypto.randomUUID(),
              });
              if (!r.ok) return setError(r.message);
              await saveRows(r.entries);
              setNewName('');
              setOpenDay(r.entries.at(-1)?.row.id ?? null);
            });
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
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </section>
    </main>
  );
}

function MoveButtons(props: {
  label: string;
  first: boolean;
  last: boolean;
  onMove: (dir: -1 | 1) => void;
}) {
  return (
    <span className="move">
      <button
        className="small"
        aria-label={`${props.label} omhoog`}
        disabled={props.first}
        onClick={() => props.onMove(-1)}
      >
        ↑
      </button>
      <button
        className="small"
        aria-label={`${props.label} omlaag`}
        disabled={props.last}
        onClick={() => props.onMove(1)}
      >
        ↓
      </button>
    </span>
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
  const [name, setName] = useState(day.name);
  const [editing, setEditing] = useState<ExerciseRow | 'new' | null>(null);
  const { run, error, setError } = useRun();
  const live = liveRows(exercises);
  const byId = new Map(live.map((e) => [e.id, e]));
  const results = query.trim()
    ? searchExercises(live, { query })
        .filter((e) => !day.exerciseIds.includes(e.id))
        .slice(0, 8)
    : [];

  const saveDay = (row: TemplateDayRow | null) =>
    row ? saveRows([{ entity: 'templateDays', row }]) : Promise.resolve();

  if (editing) {
    return (
      <ExerciseForm
        exercise={editing === 'new' ? null : editing}
        initialName={editing === 'new' ? query.trim() : ''}
        all={exercises}
        days={allDays}
        onDone={(saved) => {
          setEditing(null);
          // Nieuwe oefening vanuit deze dag: meteen op de dag zetten.
          if (saved && editing === 'new') {
            setQuery('');
            run(async () => saveDay(addExercise(day, saved.id, await stampNow())));
          }
        }}
      />
    );
  }

  return (
    <main className="auth">
      <button className="link" onClick={onBack}>
        ← Sjablonen
      </button>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            const r = renameDay(day, name, await stampNow());
            if (!r.ok) return setError(r.message);
            await saveDay(r.row);
          });
        }}
      >
        <input
          className="title-input"
          aria-label="Naam van de dag"
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
        />
        {name.trim() !== day.name && <button className="small">Hernoem</button>}
      </form>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {day.exerciseIds.length === 0 && <p className="muted">Nog geen oefeningen op deze dag.</p>}
      <ul className="list">
        {day.exerciseIds.map((id, i) => {
          const ex = byId.get(id);
          if (!ex) {
            return (
              <li key={id} className="muted">
                Onbekende of verwijderde oefening
              </li>
            );
          }
          return (
            <li key={id} className="column">
              <div className="row">
                <div>
                  <strong>{ex.name}</strong>
                  <div className="muted small">
                    {ex.setCount} sets ·{' '}
                    {ex.sameRangeForAllSets
                      ? `${ex.defaultRange.min}–${ex.defaultRange.max} reps`
                      : 'range per set'}{' '}
                    · stap {formatDecimal(ex.incrementKg)} kg
                  </div>
                </div>
                <MoveButtons
                  label={ex.name}
                  first={i === 0}
                  last={i === day.exerciseIds.length - 1}
                  onMove={(dir) =>
                    run(async () => saveDay(moveExercise(day, id, dir, await stampNow())))
                  }
                />
              </div>
              <div className="row">
                <button className="small" onClick={() => setEditing(ex)}>
                  Bewerken
                </button>
                <button
                  className="danger small"
                  onClick={() => {
                    if (
                      !confirm(
                        `${ex.name} van ${day.name} halen? De oefening en haar historie blijven bestaan.`,
                      )
                    )
                      return;
                    run(async () => saveDay(removeExercise(day, id, await stampNow())));
                  }}
                >
                  Van deze dag halen
                </button>
              </div>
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
                  run(async () => {
                    await saveDay(addExercise(day, e.id, await stampNow()));
                    setQuery('');
                  })
                }
              >
                + {e.name}
              </button>
            </li>
          ))}
        </ul>
        {query.trim() !== '' && (
          <button className="small" onClick={() => setEditing('new')}>
            Nieuwe oefening &quot;{query.trim()}&quot;
          </button>
        )}
      </section>

      <button
        className="danger small"
        onClick={() => {
          if (!confirm(`Dag ${day.name} verwijderen? Gelogde trainingen blijven bewaard.`)) return;
          run(async () => {
            await saveDay(deleteDay(day, await stampNow()));
            onBack();
          });
        }}
      >
        Dag verwijderen
      </button>
    </main>
  );
}
