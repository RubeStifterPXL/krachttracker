import { addDays, formatDecimal, toLocalDate, type MeasurementRow } from '@fit/core';
import { useMemo, useState } from 'react';
import { useLive } from '../data/app-data';
import { knownSites, logMeasurement, normalizeSite, tombstone } from './body';
import { useSaver } from './BodyScreen';
import { shortDate } from './chart';
import { TimeChart } from './TimeChart';

/** Omtrekmetingen (fase 5): per plek (uitbreidbaar door te typen) in cm, met grafiek. */
const today = () => toLocalDate(new Date().toISOString());

export function MeasurementsScreen({ onBack }: { onBack: () => void }) {
  const rows = useLive((db) => db.table<MeasurementRow, string>('measurements').toArray(), []);
  const [site, setSite] = useState('taille');
  const [date, setDate] = useState(today);
  const [cm, setCm] = useState('');
  const { save, error, busy } = useSaver();

  const live = useMemo(() => (rows ?? []).filter((r) => r.deletedAt === null), [rows]);
  const chosen = normalizeSite(site);
  const forSite = useMemo(
    () => live.filter((r) => r.site === chosen).sort((a, b) => (a.date < b.date ? -1 : 1)),
    [live, chosen],
  );
  const points = useMemo(() => forSite.map((r) => ({ date: r.date, value: r.cm })), [forSite]);

  if (!rows) return <main className="auth" aria-busy="true" />;
  const now = today();
  const first = forSite[0]?.date ?? addDays(now, -90);
  const from =
    first < addDays(now, -365) ? addDays(now, -365) : first < now ? first : addDays(now, -30);

  return (
    <main className="auth">
      <button className="link" onClick={onBack}>
        ← Terug
      </button>
      <h1>Metingen</h1>

      <section className="card">
        <div className="choices wrap" role="group" aria-label="Plek">
          {knownSites(rows).map((s) => (
            <button
              key={s}
              className={`small ${chosen === s ? 'chosen' : ''}`}
              aria-pressed={chosen === s}
              onClick={() => setSite(s)}
            >
              {s}
            </button>
          ))}
        </div>
        <form
          className="row-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save((stamp, newId) =>
              logMeasurement({ rows, date, site, cm, today: today(), now: stamp, newId }),
            ).then((ok) => ok && setCm(''));
          }}
        >
          <label>
            Plek (of typ een nieuwe)
            <input value={site} onChange={(e) => setSite(e.target.value)} maxLength={40} />
          </label>
          <label>
            Datum
            <input type="date" value={date} max={now} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            cm
            <input
              inputMode="decimal"
              value={cm}
              placeholder="bv. 84,5"
              onChange={(e) => setCm(e.target.value)}
            />
          </label>
          <button className="primary" disabled={busy}>
            Opslaan
          </button>
        </form>
        {error && (
          <p className="error small" role="alert">
            {error}
          </p>
        )}
      </section>

      <section className="card">
        <h2>{chosen || 'Plek'}</h2>
        <TimeChart points={points} connect from={from} to={now} unit="cm" pointLabel="Omtrek" />
        {forSite.length > 0 && (
          <table className="table small">
            <thead>
              <tr>
                <th>Datum</th>
                <th>cm</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {[...forSite].reverse().map((r) => (
                <tr key={r.id}>
                  <td>{shortDate(r.date)}</td>
                  <td>{formatDecimal(r.cm, 2)}</td>
                  <td>
                    <button
                      className="link danger"
                      aria-label={`Meting van ${shortDate(r.date)} verwijderen`}
                      onClick={() => {
                        if (confirm(`${r.site} van ${shortDate(r.date)} verwijderen?`)) {
                          void save((stamp) => [tombstone('measurements', r, stamp)]);
                        }
                      }}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
