/** The v0 widget registry. */
import type { WidgetData, WidgetKey } from "@sunny-os/api";
import {
  Button,
  clockTime,
  compact,
  duration,
  Empty,
  Meter,
  money,
  shortDate,
  signed,
  Tag,
  Tick,
  type WidgetDefinition,
  type WidgetViewProps,
  weekday,
} from "@sunny-os/ui";
import { Sparkline } from "@sunny-os/ui/charts";
import type { ComponentType } from "react";
import { decideApproval, setSleep, toggleTask, useApp, useScope } from "../lib/core";
import { useNow } from "../lib/hooks";
import { Link } from "../lib/router";

type View<K extends WidgetKey> = ComponentType<WidgetViewProps<WidgetData[K]>>;

const SLEEP_LABEL = {
  awake: "Awake",
  sleeping: "Sleeping",
  cant_sleep: "Can't sleep",
  waking: "Waking",
} as const;

function ClockWidget() {
  const now = new Date(useNow(1000));
  const logging = useApp((s) => s.sleep?.logging_day);
  const [time, period] = clockTime(now).split(" ");
  return (
    <div className="stack">
      <div className="clock">
        <Tick value={time!} />
        <span className="clock-period">{period}</span>
      </div>
      <div className="mono dim">
        {weekday(now)} {shortDate(now.toISOString())}
      </div>
      <div className="mono faint">logging day {logging ?? "—"}</div>
    </div>
  );
}

const SleepWidget: View<"sleep"> = ({ data }) => {
  // The dedicated sleep stream is newer than the widget poll.
  const live = useApp((s) => s.sleep) ?? data;
  return (
    <div className="stack">
      <div className="row spread">
        <Tick
          value={SLEEP_LABEL[live.state]}
          className={`headline ${live.state === "awake" ? "" : "tone-sunny tinted"}`}
        />
        <span className="mono faint">since {clockTime(live.since)}</span>
      </div>
      <div className="row wrap">
        <Button active={live.state === "awake"} onClick={() => void setSleep("awake")}>
          Awake
        </Button>
        <Button active={live.state === "sleeping"} onClick={() => void setSleep("sleeping")}>
          Sleep
        </Button>
        <Button active={live.state === "cant_sleep"} onClick={() => void setSleep("cant_sleep")}>
          Can't sleep
        </Button>
      </div>
      {live.queued_alerts > 0 && (
        <span className="mono faint">{live.queued_alerts} alerts held</span>
      )}
    </div>
  );
};

const EventsWidget: View<"events"> = ({ data, size }) => {
  if (!data.events.length) return <Empty>No events in the next three days.</Empty>;
  return (
    <ul className="list loose">
      {data.events.slice(0, size === "L" ? 5 : 2).map((event) => (
        <li key={event.id} className="stack">
          <span className="mono tone-sunny tinted">
            {weekday(event.start)} {clockTime(event.start)}
            {event.location && <span className="faint"> · {event.location}</span>}
          </span>
          <span className="truncate" title={event.title}>
            {event.title}
          </span>
        </li>
      ))}
    </ul>
  );
};

const TasksWidget: View<"tasks"> = ({ data, size }) => {
  const writable = useScope("chat");
  const limit = size === "L" ? 9 : 3;
  const rows = [...data.open, ...data.done_today].slice(0, limit);
  if (!rows.length) return <Empty>No open tasks.</Empty>;
  return (
    <ul className="list">
      {rows.map((task) => (
        <li key={task.id}>
          <label className="check grow">
            <input
              type="checkbox"
              checked={task.done}
              disabled={!writable}
              onChange={() => void toggleTask(task.id)}
            />
            <span className={task.done ? "done truncate" : "truncate"}>{task.title}</span>
          </label>
          {task.due && !task.done && <span className="mono faint">{weekday(task.due)}</span>}
        </li>
      ))}
    </ul>
  );
};

const AgentWidget: View<"agent"> = ({ data, size }) => {
  const now = useNow(1000);
  return (
    <div className="stack">
      {data.sessions.length ? (
        <ul className="list loose">
          {data.sessions.slice(0, size === "L" ? 4 : 1).map((session) => (
            <li key={session.id} className="stack">
              <div className="row">
                <Tag tone={session.status === "waiting" ? "action" : "sunny"}>{session.status}</Tag>
                <span className="mono faint truncate">{session.project}</span>
              </div>
              <span className="truncate" title={session.title}>
                {session.title}
              </span>
              {session.tool && (
                <span className="mono dim">
                  {session.tool}
                  {session.tool_started_at &&
                    ` ${Math.max(0, Math.round((now - Date.parse(session.tool_started_at)) / 1000))}s`}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No live sessions.</Empty>
      )}
      <span className="mono faint">gateway {data.gateway_latency_ms ?? "—"} ms</span>
    </div>
  );
};

const ApprovalsWidget: View<"approvals"> = ({ data, size }) => {
  const allowed = useScope("approve");
  if (!data.pending.length) return <Empty>No approvals waiting.</Empty>;
  return (
    <ul className="list loose">
      {data.pending.slice(0, size === "L" ? 3 : 1).map((item) => (
        <li key={item.id} className="approval">
          <div className="mono faint truncate">
            {item.project ?? "session"} · {item.session_title}
          </div>
          <code className="mono tone-action tinted command">{item.command}</code>
          {allowed && (
            <div className="row">
              <Button tone="action" onClick={() => void decideApproval(item.id, "once")}>
                Approve once
              </Button>
              <Button tone="alert" onClick={() => void decideApproval(item.id, "deny")}>
                Deny
              </Button>
            </div>
          )}
        </li>
      ))}
      {data.pending.length > (size === "L" ? 3 : 1) && (
        <li className="mono faint">{data.pending.length - (size === "L" ? 3 : 1)} more waiting</li>
      )}
    </ul>
  );
};

const ReadinessWidget: View<"readiness"> = ({ data, size }) => (
  <div className="stack">
    <div className="row spread">
      <Tick value={data.score ?? "—"} className="figure tone-sunny tinted" />
      <div className="mono dim right">
        <div>sleep {duration(data.sleep_minutes)}</div>
        <div>quality {data.sleep_quality ?? "—"}</div>
      </div>
    </div>
    {size === "L" ? (
      data.components.map((c) => (
        <Meter key={c.name} label={c.name.replace(/_/g, " ")} value={c.score} />
      ))
    ) : (
      <Sparkline label="Readiness, last 14 nights" values={data.trend} />
    )}
  </div>
);

const WeatherWidget: View<"weather"> = ({ data, size }) => {
  const change = data.pressure_change_24h;
  return (
    <div className="stack">
      <div className="row spread">
        <Tick value={`${Math.round(data.temp_f)}°`} className="figure" />
        <div className="mono dim right">
          <div>{data.conditions}</div>
          <div>
            {Math.round(data.high_f)}° / {Math.round(data.low_f)}°
          </div>
        </div>
      </div>
      <div className="row spread mono">
        <span>{Math.round(data.pressure_hpa)} hPa</span>
        <span className={change != null && Math.abs(change) >= 6 ? "tone-alert tinted" : "faint"}>
          {change == null ? "no prior day" : `${change > 0 ? "+" : ""}${change} in 24 h`}
        </span>
      </div>
      {size === "L" && (
        <>
          <Sparkline label="Pressure, recent days" values={data.pressure_series} />
          <div className="mono faint">tomorrow: {data.tomorrow}</div>
        </>
      )}
    </div>
  );
};

const MoneyWidget: View<"money"> = ({ data, size }) => (
  <div className="stack">
    <div className="row spread">
      <Tick value={money(data.net_worth, false)} className="headline mono" />
      <Link to="/money" className="mono faint">
        detail
      </Link>
    </div>
    <div className="mono dim">
      spent {money(data.spend_month, false)}{" "}
      <span className="faint">last month {money(data.spend_prev_month, false)}</span>
    </div>
    <div className="row">
      <Tag>{data.bills_due} bills due</Tag>
      {data.flags > 0 && <Tag tone="alert">{data.flags} unusual</Tag>}
    </div>
    {size === "L" && <div className="mono">cash {money(data.cash)}</div>}
  </div>
);

const WarrenWidget: View<"warren"> = ({ data, size }) => (
  <div className="stack">
    <div>
      <Tick
        value={signed(data.day_pnl)}
        className={`headline mono ${data.day_pnl < 0 ? "tone-alert tinted" : ""}`}
      />
      <div className="mono faint">today · total {signed(data.total_pnl)}</div>
    </div>
    <Sparkline label="Warren equity, last 30 days" values={data.curve} tone="alert" />
    {size === "L" && (
      <ul className="list">
        {data.positions.map((p) => (
          <li key={p.symbol} className="mono">
            <span className="grow">
              {p.symbol} × {compact(p.quantity)}
            </span>
            <span>{signed(p.unrealized_pnl)}</span>
          </li>
        ))}
      </ul>
    )}
  </div>
);

const SystemWidget: View<"system"> = ({ data, size }) => (
  <div className="stack">
    {data.hosts.slice(0, size === "L" ? 4 : 3).map((host) =>
      size === "L" ? (
        <div key={host.name} className="host">
          <div className="row spread">
            <span>{host.name}</span>
            {host.online ? (
              host.gpu_temp != null && <span className="mono faint">GPU {host.gpu_temp}°C</span>
            ) : (
              <Tag tone="alert">offline</Tag>
            )}
          </div>
          {host.cpu != null && <Meter label="CPU" value={host.cpu} />}
          {host.ram != null && <Meter label="RAM" value={host.ram} />}
          {host.gpu != null && <Meter label="GPU" value={host.gpu} />}
          {host.gpu_mem != null && <Meter label="VRAM" value={host.gpu_mem} />}
        </div>
      ) : (
        <div key={host.name} className="row spread mono">
          <span className="truncate">{host.name}</span>
          {host.online ? (
            <span className="dim">
              cpu {Math.round(host.cpu ?? 0)} ram {Math.round(host.ram ?? 0)}
              {host.gpu != null && ` gpu ${Math.round(host.gpu)}`}
            </span>
          ) : (
            <Tag tone="alert">offline</Tag>
          )}
        </div>
      ),
    )}
  </div>
);

const ActivityWidget: View<"activity"> = ({ data, size }) => {
  if (!data.projects.length) return <Empty>No projects.</Empty>;
  return (
    <ul className="list loose">
      {data.projects.slice(0, size === "L" ? 5 : 2).map((p) => (
        <li key={p.id} className="stack">
          <span className="truncate">{p.name}</span>
          <span className="mono faint">
            7d: {p.sessions_7d} sessions, {p.commits_7d} commits
          </span>
        </li>
      ))}
    </ul>
  );
};

export interface Widget extends WidgetDefinition<WidgetKey> {
  /** Scope needed for the data; money widgets are never offered to a kiosk. */
  scope?: string;
}

function define<K extends WidgetKey | null>(
  id: string,
  title: string,
  dataKey: K,
  staleAfterMs: number,
  component: ComponentType<never>,
  options: { lite?: boolean; scope?: string } = {},
): Widget {
  return {
    id,
    title,
    sizes: id === "clock" ? ["S", "M"] : ["S", "M", "L"],
    dataKey,
    staleAfterMs,
    lite: options.lite ?? true,
    component: component as Widget["component"],
    ...(options.scope ? { scope: options.scope } : {}),
  };
}

const MINUTE = 60_000;

export const registry: Widget[] = [
  define("clock", "Clock", null, MINUTE, ClockWidget as ComponentType<never>),
  define("sleep", "Sleep", "sleep", 5 * MINUTE, SleepWidget as ComponentType<never>),
  define("events", "Next events", "events", 15 * MINUTE, EventsWidget as ComponentType<never>),
  define("tasks", "Tasks", "tasks", 5 * MINUTE, TasksWidget as ComponentType<never>),
  define("agent", "Agent", "agent", MINUTE, AgentWidget as ComponentType<never>),
  define("approvals", "Approvals", "approvals", MINUTE, ApprovalsWidget as ComponentType<never>),
  define(
    "readiness",
    "Readiness",
    "readiness",
    60 * MINUTE,
    ReadinessWidget as ComponentType<never>,
  ),
  define("weather", "Weather", "weather", 45 * MINUTE, WeatherWidget as ComponentType<never>),
  define("money", "Money", "money", 60 * MINUTE, MoneyWidget as ComponentType<never>, {
    lite: false,
    scope: "finance:read",
  }),
  define("warren", "Warren P&L", "warren", 10 * MINUTE, WarrenWidget as ComponentType<never>, {
    lite: false,
    scope: "finance:read",
  }),
  define("system", "System", "system", 2 * MINUTE, SystemWidget as ComponentType<never>),
  define("activity", "Projects", "activity", 10 * MINUTE, ActivityWidget as ComponentType<never>, {
    lite: false,
  }),
];
