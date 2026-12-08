import { type ComponentType, memo, type ReactNode, useEffect, useRef, useState } from "react";
import { layout } from "../tokens";
import {
  type GridItem,
  moveBefore,
  nudge,
  type Placed,
  pack,
  rowsOf,
  SPANS,
  type WidgetSize,
} from "./grid";
import { Boundary, Button, Empty, ErrorState, Skeleton } from "./primitives";
import { clockTime } from "./time";

export interface WidgetViewProps<D = unknown> {
  data: D;
  size: WidgetSize;
}

export interface WidgetDefinition<K extends string = string> {
  id: string;
  title: string;
  sizes: readonly WidgetSize[];
  /** Key of the data core pushes; null for a widget that needs none. */
  dataKey: K | null;
  staleAfterMs: number;
  /** Safe to run on the Pi. */
  lite: boolean;
  component: ComponentType<WidgetViewProps<never>>;
}

export interface WidgetSource {
  status: "ok" | "stale" | "error" | "unconfigured";
  updated_at?: string | null;
  error?: string | null;
  data?: unknown;
}

export function isStale(source: WidgetSource, staleAfterMs: number, now: number): boolean {
  if (!source.updated_at) return false;
  return source.status !== "ok" || now - Date.parse(source.updated_at) > staleAfterMs;
}

/**
 * Each widget degrades on its own: last value plus "stale since", never a blank board.
 * Memoised, so edit mode or one widget's data leaves the others alone.
 */
export const WidgetFrame = memo(function WidgetFrame({
  definition,
  source,
  size,
  now,
}: {
  definition: WidgetDefinition;
  source: WidgetSource | undefined;
  size: WidgetSize;
  now: number;
}) {
  const View = definition.component as ComponentType<WidgetViewProps<unknown>>;
  const needsData = definition.dataKey !== null;
  const stale = needsData && source ? isStale(source, definition.staleAfterMs, now) : false;
  let body: ReactNode;
  if (!needsData) body = <View data={null} size={size} />;
  else if (source?.data != null) body = <View data={source.data} size={size} />;
  else if (source?.status === "unconfigured") {
    body = <Empty>Not configured. {source.error}</Empty>;
  } else if (source?.status === "error") {
    body = <ErrorState title="Source unavailable.">{source.error}</ErrorState>;
  } else body = <Skeleton />;
  return (
    <article className="widget panel" data-stale={stale || undefined}>
      <header className="panel-head">
        <h2 className="panel-title">{definition.title}</h2>
        {stale && source?.updated_at && (
          <span className="stale mono" title={source.error ?? undefined}>
            stale since {clockTime(source.updated_at)}
          </span>
        )}
      </header>
      <div className="widget-body">
        <Boundary name={definition.title}>{body}</Boundary>
      </div>
    </article>
  );
});

export function WidgetGrid({
  items,
  columns,
  height,
  editing,
  definitions,
  sources,
  now,
  onChange,
}: {
  items: GridItem[];
  columns: number;
  /** Height available for one screen of widgets. */
  height: number;
  editing: boolean;
  definitions: Map<string, WidgetDefinition>;
  sources: Record<string, WidgetSource | undefined>;
  now: number;
  onChange: (items: GridItem[]) => void;
}) {
  const placed = pack(
    items.filter((i) => definitions.has(i.id)),
    columns,
  );
  const rows = Math.max(rowsOf(placed), 1);
  const gap = Number.parseInt(layout.gridGap, 10);
  const fit = (height - gap * (Math.max(rows, 3) - 1)) / Math.max(rows, 3);
  // Three rows are meant to share one screen (the Pi has little height to spare). A taller grid
  // scrolls anyway, so its rows keep enough room for the clock and the sleep buttons.
  const floor = rows > 3 ? 200 : 150;
  const rowHeight = columns === 2 ? 170 : Math.max(floor, Math.floor(fit));
  const [dragging, setDragging] = useState<string | null>(null);
  const latest = useRef(items);
  latest.current = items;

  useEffect(() => {
    if (!dragging) return;
    let over: string | null = null;
    const move = (event: PointerEvent) => {
      const target = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>("[data-widget]")?.dataset.widget;
      if (!target || target === dragging) {
        if (!target) over = null;
        return;
      }
      if (target !== over) {
        over = target;
        onChange(moveBefore(latest.current, dragging, target));
      }
    };
    const stop = () => setDragging(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  }, [dragging, onChange]);

  const patch = (id: string, change: Partial<GridItem>) =>
    onChange(items.map((i) => (i.id === id ? { ...i, ...change } : i)));

  const cell = (p: Placed) => ({
    gridColumn: `${p.x + 1} / span ${p.w}`,
    gridRow: `${p.y + 1} / span ${p.h}`,
  });

  return (
    <div
      className="widget-grid"
      data-editing={editing || undefined}
      style={{
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        gridAutoRows: `${rowHeight}px`,
      }}
    >
      {placed.map((p) => {
        const definition = definitions.get(p.id)!;
        return (
          <div
            key={p.id}
            data-widget={p.id}
            data-dragging={dragging === p.id || undefined}
            className="widget-cell"
            style={cell(p)}
          >
            <WidgetFrame
              definition={definition}
              source={definition.dataKey ? sources[definition.dataKey] : undefined}
              size={p.size}
              now={now}
            />
            {editing && (
              <div className="widget-edit">
                <button
                  type="button"
                  className="widget-handle"
                  aria-label={`Move ${definition.title}. Drag, or use the arrow keys.`}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    setDragging(p.id);
                  }}
                  onKeyDown={(event) => {
                    const back = event.key === "ArrowLeft" || event.key === "ArrowUp";
                    const ahead = event.key === "ArrowRight" || event.key === "ArrowDown";
                    if (!back && !ahead) return;
                    event.preventDefault();
                    onChange(nudge(items, p.id, back ? -1 : 1));
                  }}
                >
                  {definition.title}
                </button>
                <div className="row">
                  {definition.sizes.map((size) => (
                    <Button
                      key={size}
                      active={size === p.size}
                      title={`${SPANS[size].w} by ${SPANS[size].h}`}
                      onClick={() => patch(p.id, { size })}
                    >
                      {size}
                    </Button>
                  ))}
                  <Button onClick={() => patch(p.id, { hidden: true })}>Hide</Button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
