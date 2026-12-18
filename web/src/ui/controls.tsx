import { formatDecimal } from '@fit/core';

/** Gedeelde duimvriendelijke bedieningselementen (sjablooneditor, oefening-editor). */
export function Stepper(props: {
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

const STEPS = [1, 1.25, 2, 2.5, 5];

/** Stapgrootte voor de +/– op het logscherm én voor de progressie (verhogen/verlagen). */
export function StepChoice({ value, onChange }: { value: number; onChange: (kg: number) => void }) {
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
