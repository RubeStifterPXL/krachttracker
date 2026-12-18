import {
  formatDecimal,
  isoWeekOf,
  isoWeekRange,
  toLocalDate,
  type ExerciseRow,
  type SessionRow,
  type SetRow,
} from '@fit/core';
import { useMemo, useState } from 'react';
import { useLive } from '../data/app-data';
import { shortDate } from '../body/chart';
import { shiftWeek, weekVolume } from './stats';

/**
 * Weekvolume (fase 4c): harde sets per spiergroep in een ISO-week (ma–zo, Brussel).
 * Primaire spiergroep 1, secundaire 0,5; opwarmsets tellen niet. Eén reeks: horizontale
 * balken met het getal erbij (geen kleur nodig om te lezen).
 */
export function VolumeScreen({ onBack }: { onBack: () => void }) {
  const exercises = useLive((db) => db.table<ExerciseRow, string>('exercises').toArray(), []);
  const sessions = useLive((db) => db.table<SessionRow, string>('sessions').toArray(), []);
  const sets = useLive((db) => db.table<SetRow, string>('sets').toArray(), []);
  const thisWeek = isoWeekOf(toLocalDate(new Date().toISOString()));
  const [week, setWeek] = useState(thisWeek);

  const rows = useMemo(
    () => (exercises && sessions && sets ? weekVolume(week, exercises, sessions, sets) : []),
    [week, exercises, sessions, sets],
  );
  if (!exercises || !sessions || !sets) return <main className="auth" aria-busy="true" />;
  const range = isoWeekRange(week);
  const max = Math.max(...rows.map((r) => r.sets), 1);

  return (
    <main className="auth">
      <button className="link" onClick={onBack}>
        ← Terug
      </button>
      <h1>Weekvolume</h1>
      <div className="row">
        <button
          className="small"
          aria-label="Vorige week"
          onClick={() => setWeek(shiftWeek(week, -1))}
        >
          ←
        </button>
        <strong>
          {week.replace('-W', ' · week ')}{' '}
          <span className="muted small">
            ({shortDate(range.start)} – {shortDate(range.end)})
          </span>
        </strong>
        <button
          className="small"
          aria-label="Volgende week"
          disabled={week >= thisWeek}
          onClick={() => setWeek(shiftWeek(week, 1))}
        >
          →
        </button>
      </div>
      <section className="card">
        <p className="muted small">Harde sets: primaire spiergroep 1, secundaire 0,5.</p>
        {rows.length === 0 ? (
          <p className="muted">Geen werksets in deze week.</p>
        ) : (
          <ul className="volume">
            {rows.map((r) => (
              <li key={r.muscle}>
                <span className="volume-name">{r.muscle}</span>
                <span className="volume-bar" aria-hidden="true">
                  <i style={{ width: `${(r.sets / max) * 100}%` }} />
                </span>
                <strong className="volume-value">{formatDecimal(r.sets, 1)}</strong>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
