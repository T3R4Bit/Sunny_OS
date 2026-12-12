import { useState } from "react";

export type ChartTone = "brand" | "danger" | "warning";

export interface ChartPoint {
  label: string;
  value: number | null | undefined;
}

/** Path with gaps wherever a value is missing; a missing day is never drawn as zero. */
export function linePath(
  values: (number | null | undefined)[],
  width: number,
  height: number,
  low: number,
  high: number,
): string {
  const span = high - low || 1;
  const step = values.length > 1 ? width / (values.length - 1) : 0;
  let path = "";
  let pen = false;
  values.forEach((value, i) => {
    if (value == null) {
      pen = false;
      return;
    }
    const x = values.length > 1 ? i * step : width / 2;
    const y = height - ((value - low) / span) * height;
    path += `${pen ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)} `;
    // A lone point still needs a visible mark.
    if (!pen && values[i + 1] == null) path += `h0.1 `;
    pen = true;
  });
  return path.trim();
}

export function extent(values: (number | null | undefined)[]): [number, number] {
  const known = values.filter((v): v is number => v != null);
  if (!known.length) return [0, 1];
  const low = Math.min(...known);
  const high = Math.max(...known);
  const pad = (high - low) * 0.1 || Math.abs(high) * 0.1 || 1;
  return [low >= 0 ? Math.max(0, low - pad) : low - pad, high + pad];
}

export function Sparkline({
  values,
  tone = "brand",
  label,
}: {
  values: (number | null | undefined)[];
  tone?: ChartTone;
  label: string;
}) {
  const [low, high] = extent(values);
  return (
    <svg className="spark" viewBox="0 -2 100 34" preserveAspectRatio="none" role="img">
      <title>{label}</title>
      <path className={`line tone-${tone}`} d={linePath(values, 100, 30, low, high)} />
    </svg>
  );
}

export function LineChart({
  title,
  points,
  tone = "brand",
  format = (v) => String(Math.round(v * 10) / 10),
  ceiling,
}: {
  title: string;
  points: ChartPoint[];
  tone?: ChartTone;
  format?: (value: number) => string;
  /** A value the axis cannot pass, such as 100 for a percentage. */
  ceiling?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const values = points.map((p) => p.value);
  const [low, padded] = extent(values);
  const high = ceiling == null ? padded : Math.min(ceiling, padded);
  const lastKnown = points.findLast((p) => p.value != null);
  const shown = hover == null ? lastKnown : points[hover];
  return (
    <figure className="chart">
      <figcaption className="row spread">
        <span className="label">{title}</span>
        <span className="mono">
          <span className="faint">{shown?.label ?? ""} </span>
          {shown?.value == null ? "no data" : format(shown.value)}
        </span>
      </figcaption>
      {lastKnown ? (
        <div className="chart-frame">
          <div className="chart-scale mono faint">
            <span>{format(high)}</span>
            <span>{format(low)}</span>
          </div>
          <svg
            viewBox="0 -3 600 126"
            preserveAspectRatio="none"
            role="img"
            onPointerMove={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              const ratio = (event.clientX - box.left) / box.width;
              setHover(
                Math.max(0, Math.min(points.length - 1, Math.round(ratio * (points.length - 1)))),
              );
            }}
            onPointerLeave={() => setHover(null)}
          >
            <title>{`${title}, ${points.length} points`}</title>
            {[0, 60, 120].map((y) => (
              <line key={y} className="grid-line" x1="0" x2="600" y1={y} y2={y} />
            ))}
            <path className={`line tone-${tone}`} d={linePath(values, 600, 120, low, high)} />
            {hover != null && (
              <line
                className="cursor-line"
                x1={(hover / Math.max(1, points.length - 1)) * 600}
                x2={(hover / Math.max(1, points.length - 1)) * 600}
                y1="0"
                y2="120"
              />
            )}
          </svg>
        </div>
      ) : (
        <p className="empty">No data in this period.</p>
      )}
      <div className="row spread mono faint">
        <span>{points[0]?.label}</span>
        <span>{points.at(-1)?.label}</span>
      </div>
    </figure>
  );
}

export interface BarRow {
  label: string;
  value: number;
  previous?: number | null;
}

/** Horizontal bars, with an optional quieter bar for the previous period. */
export function Bars({
  rows,
  tone = "brand",
  format = (v) => String(v),
  max,
}: {
  rows: BarRow[];
  tone?: ChartTone;
  format?: (value: number) => string;
  max?: number;
}) {
  const top = max ?? Math.max(1, ...rows.flatMap((r) => [r.value, r.previous ?? 0]));
  const width = (v: number) => `${Math.max(0, (v / top) * 100)}%`;
  return (
    <ul className="bars">
      {rows.map((row) => (
        <li key={row.label}>
          <span className="bar-label">{row.label}</span>
          <svg className="bar-plot" aria-hidden="true">
            <rect
              className={`bar-now tone-${tone}`}
              y="1"
              height={row.previous == null ? 12 : 7}
              width={width(row.value)}
            />
            {row.previous != null && (
              <rect
                className={`bar-before tone-${tone}`}
                y="10"
                height="3"
                width={width(row.previous)}
              />
            )}
          </svg>
          <span className="mono">
            {format(row.value)}
            {row.previous != null && <span className="faint"> / {format(row.previous)}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
