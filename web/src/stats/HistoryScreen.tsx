import {
  formatDecimal,
  formatRange,
  searchExercises,
  type ExerciseRow,
  type SessionRow,
  type SetRow,
} from '@fit/core';
import { useMemo, useState } from 'react';
import { useLive } from '../data/app-data';
import { shortDate } from '../body/chart';
import { exerciseHistory, exercisesByRecency } from './stats';

/**
 * Historie per oefening (fase 4c): PR's per aantal reps en alle sessies met gewicht × reps.
 * Bewust een APART scherm: het logscherm toont geen vorige reps (CLAUDE.md).
 */
export function HistoryScreen({ onBack }: { onBack: () => void }) {
  const exercises = useLive((db) => db.table<ExerciseRow, string>('exercises').toArray(), []);
  const sessions = useLive((db) => db.table<SessionRow, string>('sessions').toArray(), []);
  const sets = useLive((db) => db.table<SetRow, string>('sets').toArray(), []);
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const ordered = useMemo(
    () => (exercises && sessions && sets ? exercisesByRecency(exercises, sessions, sets) : []),
    [exercises, sessions, sets],
  );
  if (!exercises || !sessions || !sets) return <main className="auth" aria-busy="true" />;

  const open = ordered.find((o) => o.exercise.id === openId)?.exercise;
  if (open) {
    return (
      <ExerciseHistory
        exercise={open}
        sessions={sessions}
        sets={sets}
        onBack={() => setOpenId(null)}
      />
    );
  }

  const matching = query.trim()
    ? new Set(
        searchExercises(
          ordered.map((o) => o.exercise),
          { query },
        ).map((e) => e.id),
      )
    : null;
  const shown = ordered.filter((o) => !matching || matching.has(o.exercise.id));

  return (
    <main className="auth">
      <button className="link" onClick={onBack}>
        ← Terug
      </button>
      <h1>Historie</h1>
      <input
        type="search"
        placeholder="Zoek oefening (bv. bench, roeien)"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul className="list">
        {shown.map(({ exercise, lastDate }) => (
          <li key={exercise.id}>
            <button className="secondary" onClick={() => setOpenId(exercise.id)}>
              {exercise.name}{' '}
              <span className="muted small">
                · {lastDate ? `laatst ${shortDate(lastDate)}` : 'nog niet getraind'}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </main>
  );
}

function ExerciseHistory(props: {
  exercise: ExerciseRow;
  sessions: readonly SessionRow[];
  sets: readonly SetRow[];
  onBack: () => void;
}) {
  const { exercise } = props;
  const h = useMemo(
    () => exerciseHistory(exercise.id, props.sessions, props.sets),
    [exercise.id, props.sessions, props.sets],
  );
  return (
    <main className="auth">
      <button className="link" onClick={props.onBack}>
        ← Historie
      </button>
      <h1>{exercise.name}</h1>

      <section className="card">
        <h2>PR&apos;s per aantal reps</h2>
        {h.prs.length === 0 ? (
          <p className="muted small">Nog geen werksets gelogd.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Reps</th>
                <th>Gewicht</th>
                <th>Datum</th>
              </tr>
            </thead>
            <tbody>
              {h.prs.map((p) => (
                <tr key={p.reps}>
                  <td>{p.reps}</td>
                  <td>
                    <strong>{formatDecimal(p.weightKg, 2)} kg</strong>
                  </td>
                  <td className="muted">{shortDate(p.date)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {h.sessions.map((s) => (
        <section key={s.sessionId} className="card">
          <h2>{shortDate(s.date)}</h2>
          <table className="table">
            <tbody>
              {s.sets.map((x) => (
                <tr key={x.id} className={x.isWarmup ? 'muted' : ''}>
                  <td>{x.label}</td>
                  <td>
                    {formatDecimal(x.weightKg, 2)} kg × <strong>{x.reps}</strong>
                    {x.pr && <span className="pr-badge"> PR</span>}
                  </td>
                  <td className="muted small">
                    {formatRange(x.range)}
                    {x.rir !== null ? ` · RIR ${x.rir}` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {s.sets
            .filter((x) => x.note)
            .map((x) => (
              <p key={x.id} className="small muted">
                {x.label}: {x.note}
              </p>
            ))}
        </section>
      ))}
    </main>
  );
}
