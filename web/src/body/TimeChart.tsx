import { formatDecimal, type PhaseZone } from '@fit/core';
import { useMemo, useState } from 'react';
import { buildTimeChart, nearestDate, shortDate, type TimePoint } from './chart';

/**
 * Tijdgrafiek (SVG, geen bibliotheek): losse metingen als punten, optioneel een lijn
 * (7-daags gemiddelde) en fase-zones (bulk/cut) met label. Tikken of slepen toont een
 * crosshair met de waarden van die dag. De lijst onder de grafiek is de tabelweergave.
 * Kleuren: gevalideerd op de donkere kaart (dataviz-validator, 2026-12-18).
 */
export function TimeChart(props: {
  points: readonly TimePoint[];
  line?: readonly TimePoint[];
  zones?: readonly PhaseZone[];
  from: string;
  to: string;
  unit: string;
  pointLabel: string;
  lineLabel?: string;
  /** Punten verbinden met een gedempte lijn (zelfde reeks, geen extra legende). */
  connect?: boolean;
}) {
  const { points, line, zones, from, to } = props;
  const model = useMemo(
    () =>
      buildTimeChart({
        points,
        from,
        to,
        ...(line ? { line } : {}),
        ...(zones ? { zones } : {}),
      }),
    [points, line, zones, from, to],
  );
  const [active, setActive] = useState<string | null>(null);

  if (!model) return <p className="muted small">Nog geen metingen in deze periode.</p>;
  const { box } = model;
  const dot = model.dots.find((d) => d.date === active);
  const avg = model.line.find((d) => d.date === active);
  const ax = dot?.x ?? avg?.x;

  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * box.width;
    setActive(nearestDate(model, px));
  };

  return (
    <figure className="chart">
      <div className="chart-legend small">
        <span>
          <i className="key key-dot" /> {props.pointLabel}
        </span>
        {props.lineLabel && (
          <span>
            <i className="key key-line" /> {props.lineLabel}
          </span>
        )}
      </div>
      <svg
        viewBox={`0 0 ${box.width} ${box.height}`}
        role="img"
        aria-label={`${props.pointLabel} van ${shortDate(from)} tot ${shortDate(to)}`}
        onPointerDown={pick}
        onPointerMove={(e) => (e.buttons > 0 || e.pointerType === 'mouse') && pick(e)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
      >
        {model.zones.map((z, i) => (
          <g key={i} className={`zone zone-${z.type}`}>
            <rect x={z.x} y={box.top} width={z.width} height={box.height - box.top - box.bottom} />
            {z.width > 28 && (
              <text x={z.x + 4} y={box.top - 6}>
                {z.label}
              </text>
            )}
          </g>
        ))}
        {model.yTicks.map((t) => (
          <g key={t.value} className="grid">
            <line x1={box.left} x2={box.width - box.right} y1={t.y} y2={t.y} />
            <text x={box.left - 6} y={t.y + 4} textAnchor="end">
              {t.label}
            </text>
          </g>
        ))}
        {model.xTicks.map((t, i) => (
          <text
            key={t.date}
            className="axis"
            x={t.x}
            y={box.height - 6}
            textAnchor={i === 0 ? 'start' : i === model.xTicks.length - 1 ? 'end' : 'middle'}
          >
            {t.label}
          </text>
        ))}
        {props.connect && model.dots.length > 1 && (
          <path
            className="connect"
            d={model.dots
              .map((d, i) => `${i === 0 ? 'M' : 'L'}${d.x.toFixed(1)},${d.y.toFixed(1)}`)
              .join('')}
          />
        )}
        {model.dots.map((d) => (
          <circle key={d.date} className="point" cx={d.x} cy={d.y} r={3.5} />
        ))}
        {model.linePath && <path className="avg" d={model.linePath} />}
        {ax !== undefined && (
          <g className="cross">
            <line x1={ax} x2={ax} y1={box.top} y2={box.height - box.bottom} />
            {dot && <circle cx={dot.x} cy={dot.y} r={5} />}
            {avg && <circle className="cross-avg" cx={avg.x} cy={avg.y} r={5} />}
          </g>
        )}
      </svg>
      <figcaption className="small chart-readout" aria-live="polite">
        {active ? (
          <>
            <strong>{shortDate(active)}</strong>
            {dot &&
              ` · ${props.pointLabel.toLowerCase()} ${formatDecimal(dot.value, 2)} ${props.unit}`}
            {avg &&
              props.lineLabel &&
              ` · ${props.lineLabel.toLowerCase()} ${formatDecimal(avg.value, 2)} ${props.unit}`}
          </>
        ) : (
          <span className="muted">Tik op de grafiek voor de waarden van een dag.</span>
        )}
      </figcaption>
    </figure>
  );
}
