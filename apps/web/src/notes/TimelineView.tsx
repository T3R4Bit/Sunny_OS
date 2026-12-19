/** A database's rows as bars over days. Drag a bar to move it, or one of its ends to stretch it. */
import { Button, Empty, Segmented, weekday } from "@sunny-os/ui";
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { addMonths, dayOf, monthName } from "./calendar";
import { asText, type Info, type Row, type Value, type View } from "./database";
import {
  type Bar,
  bars,
  daysBetween,
  dragged,
  frame,
  type Grip,
  onDay,
  SCALES,
  type Scale,
} from "./timeline";

interface Drag {
  path: string;
  grip: Grip;
  from: number;
  by: number;
}

export function Timeline({
  rows,
  info,
  view,
  editable,
  set,
  onPeek,
}: {
  rows: Row[];
  info: Info;
  view: View;
  editable: boolean;
  set: (row: Row, values: Record<string, Value | null>) => Promise<void>;
  onPeek: (path: string) => void;
}) {
  const today = dayOf(new Date());
  const [scale, setScale] = useState<Scale>("months");
  const [day, setDay] = useState(today);
  const [drag, setDrag] = useState<Drag | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const start = info.columns?.find((c) => c.name === view.date);
  const end = info.columns?.find((c) => c.name === view.end && c !== start);
  const { day: width, months } = SCALES[scale];
  const days = frame(day, scale);
  const first = days[0]!;
  const at = (d: string) => daysBetween(first, d) * width;

  // Opens with the chosen day near the left, not at the first day that is drawn.
  useEffect(() => {
    box.current?.scrollTo({ left: Math.max(0, (daysBetween(first, day) - 7) * width) });
  }, [first, day, width]);

  if (!start) return <Empty>Choose a date column under View.</Empty>;
  const placed = bars(rows, info, start.name, end?.name ?? "");
  const loose = rows.filter((row) => !placed.some((bar) => bar.row === row));
  const movable = editable && start.kind === "date";
  const stretchable = movable && end?.kind === "date";

  const finish = (bar: Bar, next: { from: string; to: string }) => {
    const values: Record<string, Value> = {};
    const put = (name: string, d: string) => {
      values[name] = onDay(asText(bar.row.props[name]), d);
    };
    if (next.from !== bar.from) put(start.name, next.from);
    if (stretchable && (next.to !== bar.to || (bar.row.props[end.name] && next.to < bar.to))) {
      put(end.name, next.to);
    }
    if (Object.keys(values).length) void set(bar.row, values);
  };

  const moved = (event: PointerEvent, from: number) => Math.round((event.clientX - from) / width);
  const grips = (bar: Bar, grip: Grip) => {
    const mine = drag?.path === bar.row.path && drag.grip === grip ? drag : null;
    return {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag({ path: bar.row.path, grip, from: event.clientX, by: 0 });
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        if (!mine) return;
        const by = moved(event, mine.from);
        if (by !== mine.by) setDrag({ ...mine, by });
      },
      onPointerUp: (event: PointerEvent<HTMLElement>) => {
        if (!mine) return;
        setDrag(null);
        // From where it was let go: after a quick drag the last move may not have been drawn yet.
        const by = moved(event, mine.from);
        if (by) finish(bar, dragged(bar, by, grip));
        else if (grip === "move") onPeek(bar.row.path);
      },
      onPointerCancel: () => setDrag(null),
    };
  };
  const keys = (bar: Bar) => (event: KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      return onPeek(bar.row.path);
    }
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!by) return;
    event.preventDefault();
    finish(bar, dragged(bar, by, event.shiftKey && stretchable ? "end" : "move"));
  };

  return (
    <>
      <div className="row wrap">
        <span className="strong">{monthName(day)}</span>
        <Button size="sm" aria-label="Earlier" onClick={() => setDay(addMonths(day, -months))}>
          ‹
        </Button>
        <Button size="sm" onClick={() => setDay(today)}>
          Today
        </Button>
        <Button size="sm" aria-label="Later" onClick={() => setDay(addMonths(day, months))}>
          ›
        </Button>
        <Segmented
          label="Scale"
          value={scale}
          options={[
            { value: "weeks", label: "Weeks" },
            { value: "months", label: "Months" },
            { value: "year", label: "Year" },
          ]}
          onChange={setScale}
        />
        {movable && (
          <span className="caption">
            Drag a bar to move it{stretchable ? ", or an end to stretch it" : ""}.
          </span>
        )}
      </div>
      <div className="timeline" ref={box}>
        <div className="timeline-inside" style={{ width: days.length * width }}>
          <div className="timeline-head" aria-hidden="true">
            {days
              .filter((d) => d.endsWith("-01"))
              .map((d) => (
                <span key={d} className="label timeline-month" style={{ left: at(d) }}>
                  {scale === "year" ? monthName(d).slice(0, 3) : monthName(d)}
                </span>
              ))}
            {scale !== "year" &&
              days
                .filter((d) => scale === "weeks" || weekday(d).startsWith("Mon"))
                .map((d) => (
                  <span key={d} className="mono timeline-day" style={{ left: at(d) }}>
                    {+d.slice(8)}
                  </span>
                ))}
          </div>
          {today >= first && today <= days.at(-1)! && (
            <span className="timeline-now" style={{ left: at(today) }} />
          )}
          {placed.map((bar) => {
            const { path, icon, title } = bar.row;
            const shown = drag?.path === path ? dragged(bar, drag.by, drag.grip) : bar;
            const left = at(shown.from);
            const size = (daysBetween(shown.from, shown.to) + 1) * width;
            const dates = shown.to === shown.from ? shown.from : `${shown.from} to ${shown.to}`;
            return (
              <div key={path} className="timeline-row">
                {left + size > 0 && left < days.length * width ? (
                  <div
                    className="timeline-bar"
                    data-dragging={drag?.path === path || undefined}
                    style={{ left, width: size }}
                  >
                    {stretchable && <span className="timeline-grip" {...grips(bar, "start")} />}
                    <button
                      type="button"
                      className="timeline-name"
                      title={`${title}: ${dates}`}
                      {...(movable
                        ? { ...grips(bar, "move"), onKeyDown: keys(bar) }
                        : { onClick: () => onPeek(path) })}
                    >
                      {icon} {title}
                    </button>
                    {stretchable && (
                      <span className="timeline-grip" data-end="" {...grips(bar, "end")} />
                    )}
                  </div>
                ) : (
                  // Outside the days drawn: a way to it rather than an empty line.
                  <Button
                    size="sm"
                    tone="ghost"
                    className="timeline-away"
                    onClick={() => setDay(bar.from)}
                  >
                    {title}, {bar.from}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {loose.length > 0 && (
        <div className="row wrap">
          <span className="caption">No {start.name}:</span>
          {loose.map((row) => (
            <Button key={row.path} size="sm" tone="ghost" onClick={() => onPeek(row.path)}>
              {row.title}
            </Button>
          ))}
        </div>
      )}
    </>
  );
}
