/** What Sunny is doing now: a line along the top of the canvas and a short label. */
import type { StateView } from "./model";

export function StateEdge({ view }: { view: StateView }) {
  return (
    <div
      className={`state-edge tone-${view.tone}`}
      data-state={view.state}
      data-moving={view.moving || undefined}
      aria-hidden="true"
    />
  );
}

export function StateBadge({ view }: { view: StateView }) {
  return (
    <span
      className={`state-badge tone-${view.tone}`}
      data-state={view.state}
      data-moving={view.moving || undefined}
      role="status"
      aria-live="polite"
    >
      <span className="state-dot" aria-hidden="true" />
      {view.label}
    </span>
  );
}
