import {
  formatDecimal,
  formatLoad,
  isBodyweightExercise,
  parseDecimal,
  type ExerciseRow,
  type SessionRow,
  type SetRow,
  type TemplateDayRow,
} from '@fit/core';
import { useState } from 'react';
import { getDb, saveRows, stampNow, useLive } from '../data/app-data';
import { dismissFailure, listFailures, setActiveSessionId } from '../data/store';
import {
  buildSet,
  finishPlan,
  nextWarmupNumber,
  slotsFor,
  startSession,
  stepWeight,
  targetsForSession,
  type Slot,
} from './workout';

/**
 * Logscherm (fase 4a): één duim, grote knoppen. Per set alleen "S1 32,5 kg · 6–10";
 * GEEN vorige reps. Elke set wordt bij "Set klaar" meteen lokaal opgeslagen (outbox), dus
 * een half afgewerkte training overleeft het sluiten van de app.
 */
const live = <T extends { deletedAt: string | null }>(rows: T[] = []) =>
  rows.filter((r) => r.deletedAt === null);

export function LogScreen({ onBack }: { onBack: () => void }) {
  const data = useLive(
    async (db) => ({
      days: live(await db.table<TemplateDayRow, string>('templateDays').toArray()),
      exercises: await db.table<ExerciseRow, string>('exercises').toArray(),
      sessions: await db.table<SessionRow, string>('sessions').toArray(),
      sets: await db.table<SetRow, string>('sets').toArray(),
      activeId:
        (
          await db
            .table<{ key: string; value: string | null }, string>('meta')
            .get('activeSessionId')
        )?.value ?? null,
    }),
    [],
  );
  if (!data) return <main className="auth" aria-busy="true" />;

  const active = data.sessions.find((s) => s.id === data.activeId && s.deletedAt === null);
  if (!active) return <DayPicker days={data.days} onBack={onBack} />;
  return (
    <Workout
      session={active}
      day={data.days.find((d) => d.id === active.templateDayId)}
      exercises={data.exercises}
      sessions={data.sessions}
      sets={data.sets}
      onBack={onBack}
    />
  );
}

function DayPicker({ days, onBack }: { days: TemplateDayRow[]; onBack: () => void }) {
  return (
    <main className="auth">
      <button className="link" onClick={onBack}>
        ← Terug
      </button>
      <h1>Training starten</h1>
      {days.length === 0 && (
        <p className="muted">Nog geen sjabloondagen. Maak er eerst een aan bij Sjablonen.</p>
      )}
      {[...days]
        .sort((a, b) => a.position - b.position)
        .map((d) => (
          <button
            key={d.id}
            className="primary"
            disabled={d.exerciseIds.length === 0}
            onClick={() =>
              void (async () => {
                const entry = startSession({
                  templateDayId: d.id,
                  now: await stampNow(),
                  newId: () => crypto.randomUUID(),
                });
                await saveRows([entry]);
                await setActiveSessionId(await getDb(), entry.row.id);
              })()
            }
          >
            {d.name}
          </button>
        ))}
    </main>
  );
}

function Workout(props: {
  session: SessionRow;
  day: TemplateDayRow | undefined;
  exercises: ExerciseRow[];
  sessions: SessionRow[];
  sets: SetRow[];
  onBack: () => void;
}) {
  const { session, day, exercises, sessions, sets, onBack } = props;
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const inSession = sets.filter((s) => s.sessionId === session.id);

  return (
    <main className="auth">
      <header className="bar">
        <button className="link" onClick={onBack}>
          ← Start
        </button>
        <span className="muted small">{day?.name ?? 'Training'}</span>
      </header>
      <Failures />
      {(day?.exerciseIds ?? []).map((id) => {
        const exercise = byId.get(id);
        if (!exercise || exercise.deletedAt) return null;
        return (
          <ExerciseCard
            key={id}
            exercise={exercise}
            session={session}
            inSession={inSession}
            targets={targetsForSession(exercise, sessions, sets, session.id)}
          />
        );
      })}
      <button
        className="secondary"
        onClick={() =>
          void (async () => {
            const plan = finishPlan(session, inSession, await stampNow());
            if (!confirm(plan.message)) return;
            if (plan.entries.length > 0) await saveRows(plan.entries);
            await setActiveSessionId(await getDb(), null);
            onBack();
          })()
        }
      >
        Training afronden
      </button>
    </main>
  );
}

function ExerciseCard(props: {
  exercise: ExerciseRow;
  session: SessionRow;
  inSession: SetRow[];
  targets: ReturnType<typeof targetsForSession>;
}) {
  const { exercise, session, inSession, targets } = props;
  const [extraWarmups, setExtraWarmups] = useState(0);
  const slots = slotsFor(exercise, inSession, targets, extraWarmups);

  return (
    <section className="card">
      <div className="row">
        <h2>{exercise.name}</h2>
        <button
          className="small"
          aria-label={`Opwarmset W${nextWarmupNumber(slots)} toevoegen`}
          onClick={() => setExtraWarmups((n) => n + 1)}
        >
          W
        </button>
      </div>
      {slots.map((slot) => (
        <SlotRow key={slot.label} slot={slot} exercise={exercise} session={session} />
      ))}
    </section>
  );
}

function SlotRow(props: { slot: Slot; exercise: ExerciseRow; session: SessionRow }) {
  const { slot, exercise, session } = props;
  const logged = slot.logged;
  const [open, setOpen] = useState(!logged);
  const [weight, setWeight] = useState(
    logged
      ? formatDecimal(logged.weightKg)
      : slot.defaultWeightKg === null
        ? ''
        : formatDecimal(slot.defaultWeightKg),
  );
  const [reps, setReps] = useState(logged ? String(logged.reps) : '');
  const [rir, setRir] = useState(
    logged?.rir === null || logged?.rir === undefined ? '' : String(logged.rir),
  );
  const [note, setNote] = useState(logged?.note ?? '');
  const [error, setError] = useState<string | null>(null);

  const target = slot.isWarmup
    ? 'opwarmset'
    : `${formatLoad(slot.defaultWeightKg, exercise.id)} · ${slot.range.min}–${slot.range.max}`;

  if (logged && !open) {
    return (
      <div className="row slot done">
        <span>
          <strong>{slot.label}</strong> ✓ {formatLoad(logged.weightKg, exercise.id)} × {logged.reps}
        </span>
        <button className="small" onClick={() => setOpen(true)}>
          Wijzig
        </button>
      </div>
    );
  }

  const weightNum = parseDecimal(weight);
  return (
    <div className="slot">
      <div className="row">
        <strong>{slot.label}</strong>
        <span className="muted">{target}</span>
      </div>
      <div className="stepper">
        <span className="muted small">{isBodyweightExercise(exercise.id) ? '+kg' : 'kg'}</span>
        <button
          className="small"
          aria-label={`${slot.label} gewicht min`}
          onClick={() => setWeight(formatDecimal(stepWeight(weightNum, -1, exercise.incrementKg)))}
        >
          –
        </button>
        <input
          className="num"
          inputMode="decimal"
          value={weight}
          onChange={(e) => setWeight(e.target.value)}
          aria-label={`${slot.label} gewicht`}
        />
        <button
          className="small"
          aria-label={`${slot.label} gewicht plus`}
          onClick={() => setWeight(formatDecimal(stepWeight(weightNum, 1, exercise.incrementKg)))}
        >
          +
        </button>
      </div>
      <div className="stepper">
        <span className="muted small">reps</span>
        <button
          className="small"
          aria-label={`${slot.label} reps min`}
          onClick={() => setReps(String(Math.max(0, (Number(reps) || 0) - 1)))}
        >
          –
        </button>
        <input
          className="num"
          inputMode="numeric"
          value={reps}
          onChange={(e) => setReps(e.target.value.replace(/\D/g, ''))}
          aria-label={`${slot.label} reps`}
        />
        <button
          className="small"
          aria-label={`${slot.label} reps plus`}
          onClick={() => setReps(String((Number(reps) || 0) + 1))}
        >
          +
        </button>
      </div>
      <div className="row">
        {!slot.isWarmup && (
          <input
            className="num"
            inputMode="numeric"
            placeholder="RIR"
            value={rir}
            onChange={(e) => setRir(e.target.value.replace(/\D/g, ''))}
            aria-label={`${slot.label} RIR (optioneel)`}
          />
        )}
        <input
          placeholder="Notitie"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
          aria-label={`${slot.label} notitie`}
        />
      </div>
      <button
        className="primary"
        onClick={() =>
          void (async () => {
            const r = buildSet({
              session,
              exercise,
              setNumber: slot.setNumber,
              isWarmup: slot.isWarmup,
              range: slot.range,
              weightKg: weight.trim() === '' ? null : weightNum,
              reps: reps === '' ? null : Number(reps),
              rir: rir === '' ? null : Number(rir),
              note,
              now: await stampNow(),
              newId: () => crypto.randomUUID(),
              ...(logged ? { existingId: logged.id } : {}),
            });
            if (!r.ok) return setError(r.message);
            setError(null);
            await saveRows([r.entry]);
            setOpen(false);
          })()
        }
      >
        Set klaar
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Door de server geweigerde wijzigingen: blijven zichtbaar tot je ze zelf wegklikt. */
export function Failures() {
  const failures = useLive((db) => listFailures(db), []);
  if (!failures || failures.length === 0) return null;
  return (
    <section className="card" role="alert">
      <h2 className="error">Niet opgeslagen op de server ({failures.length})</h2>
      {failures.map((f) => (
        <div key={`${f.entry.entity}:${f.entry.row.id}`} className="row">
          <span className="small">
            {f.entry.entity}: {f.issues.map((i) => i.message).join('; ') || 'ongeldig'}
          </span>
          <button
            className="small"
            onClick={() => void (async () => dismissFailure(await getDb(), f.entry))()}
          >
            Wegklikken
          </button>
        </div>
      ))}
    </section>
  );
}
