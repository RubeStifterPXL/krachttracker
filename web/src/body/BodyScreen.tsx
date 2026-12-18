import {
  addDays,
  formatDecimal,
  movingAverage7,
  phaseProgress,
  phaseZones,
  toLocalDate,
  type BodyweightRow,
  type OutboxEntry,
  type PhaseRow,
  type PhaseType,
} from '@fit/core';
import { useMemo, useState } from 'react';
import { saveRows, stampNow, useLive } from '../data/app-data';
import { logWeight, setPhase, tombstone, type Result } from './body';
import { shortDate } from './chart';
import { TimeChart } from './TimeChart';

/**
 * Lichaam (fase 5): dagelijks gewicht met 7-daags gemiddelde, grafiek met bulk/cut-zones,
 * voortgang van de huidige fase en fases beheren. Werkt offline (lokale database).
 */
const live = <T extends { deletedAt: string | null }>(rows: readonly T[]) =>
  rows.filter((r) => r.deletedAt === null);

const today = () => toLocalDate(new Date().toISOString());
const PERIODS = [
  { days: 30, label: '30 d' },
  { days: 90, label: '90 d' },
  { days: 365, label: '1 jaar' },
] as const;

/** Opslaan met zichtbare fout (nooit stil). */
export function useSaver() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(build: (now: string, newId: () => string) => Result | OutboxEntry[]) {
    setBusy(true);
    setError(null);
    try {
      const r = build(await stampNow(), () => crypto.randomUUID());
      const entries = Array.isArray(r) ? r : r.ok ? r.entries : null;
      if (!entries) {
        setError((r as { message: string }).message);
        return false;
      }
      await saveRows(entries);
      return true;
    } catch (e) {
      setError(
        `Niet opgeslagen: ${e instanceof Error ? `${e.name}: ${e.message}` : 'onbekende fout'}`,
      );
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { save, error, busy };
}

export function BodyScreen({ onBack }: { onBack: () => void }) {
  const weights = useLive((db) => db.table<BodyweightRow, string>('bodyweight').toArray(), []);
  const phases = useLive((db) => db.table<PhaseRow, string>('phases').toArray(), []);
  const [days, setDays] = useState<number>(90);
  const [date, setDate] = useState(today);
  const [kg, setKg] = useState('');
  const { save, error, busy } = useSaver();

  const now = today();
  const liveWeights = useMemo(() => live(weights ?? []), [weights]);
  const zones = useMemo(() => phaseZones(live(phases ?? []), now), [phases, now]);
  const avg = useMemo(() => movingAverage7(liveWeights), [liveWeights]);
  const points = useMemo(() => avg.map((p) => ({ date: p.date, value: p.kg })), [avg]);
  const line = useMemo(() => avg.map((p) => ({ date: p.date, value: p.avg7 })), [avg]);

  if (!weights || !phases) return <main className="auth" aria-busy="true" />;
  const current = zones.find((z) => z.current);
  const progress = current ? phaseProgress(current, liveWeights) : null;
  const latest = avg.at(-1);
  const recent = [...avg].reverse().slice(0, 14);

  return (
    <main className="auth">
      <button className="link" onClick={onBack}>
        ← Terug
      </button>
      <h1>Lichaam</h1>

      <section className="card">
        <h2>Gewicht</h2>
        <form
          className="row-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save((stamp, newId) =>
              logWeight({ rows: weights, date, kg, today: today(), now: stamp, newId }),
            ).then((ok) => ok && setKg(''));
          }}
        >
          <label>
            Datum
            <input type="date" value={date} max={now} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            kg
            <input
              inputMode="decimal"
              placeholder={latest ? formatDecimal(latest.kg, 2) : 'bv. 81,4'}
              value={kg}
              onChange={(e) => setKg(e.target.value)}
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
        {latest && (
          <p className="small">
            Laatst: <strong>{formatDecimal(latest.kg, 2)} kg</strong> ({shortDate(latest.date)}) ·
            7-daags gemiddelde <strong>{formatDecimal(latest.avg7, 2)} kg</strong>
          </p>
        )}
      </section>

      {current && <PhaseStatus zone={current} progress={progress} />}

      <section className="card">
        <div className="choices" role="group" aria-label="Periode">
          {PERIODS.map((p) => (
            <button
              key={p.days}
              className={`small ${days === p.days ? 'chosen' : ''}`}
              aria-pressed={days === p.days}
              onClick={() => setDays(p.days)}
            >
              {p.label}
            </button>
          ))}
        </div>
        <TimeChart
          points={points}
          line={line}
          zones={zones}
          from={addDays(now, -days)}
          to={now}
          unit="kg"
          pointLabel="Gewicht"
          lineLabel="7-daags gemiddelde"
        />
      </section>

      <Phases phases={phases} />

      {recent.length > 0 && (
        <section className="card">
          <h2>Laatste metingen</h2>
          <table className="table small">
            <thead>
              <tr>
                <th>Datum</th>
                <th>kg</th>
                <th>7-d gem.</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {recent.map((p) => {
                const row = liveWeights.find((w) => w.date === p.date);
                return (
                  <tr key={p.date}>
                    <td>{shortDate(p.date)}</td>
                    <td>{formatDecimal(p.kg, 2)}</td>
                    <td>{formatDecimal(p.avg7, 2)}</td>
                    <td>
                      {row && (
                        <button
                          className="link danger"
                          aria-label={`Meting van ${shortDate(p.date)} verwijderen`}
                          onClick={() => {
                            if (confirm(`Meting van ${shortDate(p.date)} verwijderen?`)) {
                              void save((stamp) => [tombstone('bodyweight', row, stamp)]);
                            }
                          }}
                        >
                          ✕
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </main>
  );
}

function PhaseStatus({
  zone,
  progress,
}: {
  zone: ReturnType<typeof phaseZones>[number];
  progress: ReturnType<typeof phaseProgress>;
}) {
  const name = zone.type === 'bulk' ? 'Bulk' : 'Cut';
  return (
    <section className="card" aria-label="Huidige fase">
      <h2>
        <span className={`tag tag-${zone.type}`}>{name}</span> sinds {shortDate(zone.startDate)}
      </h2>
      {!progress ? (
        <p className="muted small">Nog geen gewicht gelogd in deze fase.</p>
      ) : progress.kgPerWeek === null ? (
        <p className="muted small">
          Tempo per week verschijnt na 7 dagen metingen ({progress.days} nu).
        </p>
      ) : (
        <p>
          <strong>
            {progress.kgPerWeek > 0 ? '+' : ''}
            {formatDecimal(progress.kgPerWeek, 2)} kg/week
          </strong>{' '}
          {progress.onTrack ? (
            <span className="good">✓ op schema</span>
          ) : (
            <span className="warn">
              ⚠ niet op schema ({zone.type === 'cut' ? 'gaat niet omlaag' : 'gaat niet omhoog'})
            </span>
          )}
        </p>
      )}
      {progress && zone.targetKg != null && (
        <p className="small">
          Doel {formatDecimal(zone.targetKg, 2)} kg · nog{' '}
          {formatDecimal(Math.abs(progress.remainingKg ?? 0), 2)} kg
          {progress.weeksToTarget !== null &&
            ` · ±${Math.ceil(progress.weeksToTarget)} weken aan dit tempo`}
        </p>
      )}
    </section>
  );
}

function Phases({ phases }: { phases: readonly PhaseRow[] }) {
  const [type, setType] = useState<PhaseType>('cut');
  const [start, setStart] = useState(today);
  const [target, setTarget] = useState('');
  const { save, error, busy } = useSaver();
  const list = live(phases).sort((a, b) => (a.startDate < b.startDate ? 1 : -1));

  return (
    <section className="card">
      <h2>Fases</h2>
      {list.length > 0 && (
        <ul className="list">
          {list.map((p) => (
            <li key={p.id} className="row">
              <span>
                <span className={`tag tag-${p.type}`}>{p.type === 'bulk' ? 'Bulk' : 'Cut'}</span>{' '}
                vanaf {shortDate(p.startDate)}
                {p.targetKg != null && ` · doel ${formatDecimal(p.targetKg, 2)} kg`}
              </span>
              <button
                className="link danger"
                aria-label={`Fase vanaf ${shortDate(p.startDate)} verwijderen`}
                onClick={() => {
                  if (confirm(`Fase vanaf ${shortDate(p.startDate)} verwijderen?`)) {
                    void save((stamp) => [tombstone('phases', p, stamp)]);
                  }
                }}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="row-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save((stamp, newId) =>
            setPhase({
              phases,
              type,
              startDate: start,
              targetKg: target,
              today: today(),
              now: stamp,
              newId,
            }),
          ).then((ok) => ok && setTarget(''));
        }}
      >
        <div className="choices" role="group" aria-label="Soort fase">
          {(['bulk', 'cut'] as const).map((t) => (
            <button
              type="button"
              key={t}
              className={`small ${type === t ? 'chosen' : ''}`}
              aria-pressed={type === t}
              onClick={() => setType(t)}
            >
              {t === 'bulk' ? 'Bulk' : 'Cut'}
            </button>
          ))}
        </div>
        <label>
          Start
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label>
          Doel kg (optioneel)
          <input inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} />
        </label>
        <button className="secondary" disabled={busy}>
          Fase opslaan
        </button>
      </form>
      <p className="muted small">
        Een fase loopt tot de volgende begint. Zelfde startdatum = die fase aanpassen.
      </p>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
