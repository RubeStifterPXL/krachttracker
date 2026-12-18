import { formatDecimal, searchExercises, type ExerciseRow, type TemplateDayRow } from '@fit/core';
import { useState } from 'react';
import { useLive } from '../data/app-data';
import { ExerciseForm } from './ExerciseForm';

/** Oefeningen (fase 4b): bibliotheek doorzoeken, eigen oefeningen maken, alles bewerken. */
export function ExercisesScreen({ onBack }: { onBack: () => void }) {
  const exercises = useLive((db) => db.table<ExerciseRow, string>('exercises').toArray(), []);
  const days = useLive((db) => db.table<TemplateDayRow, string>('templateDays').toArray(), []);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<ExerciseRow | 'new' | null>(null);

  if (!exercises || !days) return <main className="auth" aria-busy="true" />;
  const live = exercises.filter((e) => e.deletedAt === null);

  if (editing) {
    return (
      <ExerciseForm
        exercise={editing === 'new' ? null : editing}
        initialName={editing === 'new' ? query : ''}
        all={exercises}
        days={days}
        onDone={() => setEditing(null)}
      />
    );
  }

  const shown = (query.trim() ? searchExercises(live, { query }) : live).sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  return (
    <main className="auth">
      <button className="link" onClick={onBack}>
        ← Terug
      </button>
      <h1>Oefeningen</h1>
      <input
        type="search"
        placeholder="Zoek (bv. bench, roeien, squat)"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <button className="primary" onClick={() => setEditing('new')}>
        Nieuwe oefening{query.trim() ? ` "${query.trim()}"` : ''}
      </button>
      <ul className="list">
        {shown.map((e) => (
          <li key={e.id}>
            <button className="secondary" onClick={() => setEditing(e)}>
              {e.name}{' '}
              <span className="muted small">
                · {e.setCount} sets ·{' '}
                {e.sameRangeForAllSets
                  ? `${e.defaultRange.min}–${e.defaultRange.max}`
                  : 'range per set'}{' '}
                · stap {formatDecimal(e.incrementKg)} kg
              </span>
            </button>
          </li>
        ))}
      </ul>
    </main>
  );
}
