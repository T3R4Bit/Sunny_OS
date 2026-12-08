import { type Health as HealthData, type Schemas, unwrap } from "@sunny-os/api";
import {
  ago,
  duration,
  Empty,
  ErrorState,
  type Health as HealthTone,
  Meter,
  Panel,
  Skeleton,
  Stat,
  Status,
  shortDate,
} from "@sunny-os/ui";
import { Bars, LineChart } from "@sunny-os/ui/charts";
import { api } from "../lib/core";
import { useResource } from "../lib/hooks";
import { Link } from "../lib/router";

type Day = Schemas["HealthDay"];
type CheckState = Schemas["HealthCheck"]["state"];

const CHECK_TONES: Record<CheckState, HealthTone> = {
  complete: "ok",
  partial: "warning",
  waiting: "off",
  missing: "danger",
  failed: "danger",
  unconfigured: "off",
};

const CHARTS: [string, (d: Day) => number | null | undefined, (v: number) => string][] = [
  ["Readiness", (d) => d.readiness, (v) => String(Math.round(v))],
  ["Sleep duration", (d) => (d.sleep_minutes == null ? null : d.sleep_minutes), (v) => duration(v)],
  ["Sleep quality", (d) => d.sleep_quality, (v) => String(Math.round(v))],
  ["Stress", (d) => d.stress, (v) => String(Math.round(v))],
  ["Body battery", (d) => d.body_battery, (v) => String(Math.round(v))],
  ["Resting HR", (d) => d.resting_hr, (v) => `${Math.round(v)} bpm`],
  ["VO2 max", (d) => d.vo2max, (v) => v.toFixed(1)],
  ["Training load", (d) => d.training_load, (v) => String(Math.round(v))],
  ["Pressure", (d) => d.pressure_hpa, (v) => `${Math.round(v)} hPa`],
];

function Migraines({ trend }: { trend: Schemas["MigraineTrend"] }) {
  const answered = trend.weeks.reduce((sum, week) => sum + week.answered, 0);
  const share = (span: Schemas["MigraineSpan"]) => `${span.answered} of 30 days answered`;
  return (
    <Panel title="Migraine trend · 13 weeks" className="span-all">
      {answered ? (
        <div className="stack">
          <div className="stats">
            <Stat label="Last 30 days" value={trend.last_30.migraines} tone="brand" />
            <Stat label="30 days before" value={trend.previous_30.migraines} />
          </div>
          <LineChart
            title="Migraine days per week"
            format={(v) => `${Math.round(v)}d`}
            ceiling={7}
            points={trend.weeks.map((week) => ({
              label: `week of ${shortDate(week.start)}`,
              value: week.answered ? week.migraines : null,
            }))}
          />
          <span className="caption">
            Last 30: {share(trend.last_30)}. Before: {share(trend.previous_30)}. Unanswered days are
            not counted.
          </span>
        </div>
      ) : (
        <Empty>
          No migraine answers yet. Answer “Migraine today” in the{" "}
          <Link to="/debrief?mode=night" className="link">
            night check-in
          </Link>
          .
        </Empty>
      )}
    </Panel>
  );
}

export default function Health() {
  const resource = useResource<HealthData>(() => unwrap(api.GET("/api/health-data")), "health");
  const data = resource.data;
  return (
    <div className="page">
      <header className="page-head">
        <h1>Health</h1>
        {data && <span className="caption">Last sync {ago(data.last_sync)}</span>}
      </header>
      {resource.error && (
        <ErrorState title="Health data is unavailable." onRetry={resource.reload}>
          {resource.error}
        </ErrorState>
      )}
      {!data && !resource.error && (
        <Panel>
          <Skeleton lines={8} />
        </Panel>
      )}
      {data?.status === "unconfigured" && (
        <Panel>
          <Empty
            action={
              <Link to="/settings#connections" className="link">
                See connections in Settings
              </Link>
            }
          >
            No watch is connected. Pressure and check-ins still record.
          </Empty>
        </Panel>
      )}
      {data?.status === "error" && (
        <ErrorState title="The watch did not answer.">
          {data.error}. Showing stored data.
        </ErrorState>
      )}
      {data && (
        <div className="columns">
          {data.check.state !== "unconfigured" && (
            <Panel
              title={`Daily check · night of ${shortDate(data.check.night)}`}
              className="span-all"
              actions={<Status tone={CHECK_TONES[data.check.state]}>{data.check.state}</Status>}
            >
              <p>{data.check.statement}</p>
            </Panel>
          )}
          <Panel title={`Sunny Readiness · night of ${shortDate(data.today.day)}`}>
            <div className="stats">
              <Stat label="Readiness" value={data.today.score ?? "—"} tone="brand" />
              <Stat label="Sleep" value={duration(data.today.sleep_minutes)} />
              <Stat label="Quality" value={data.today.sleep_quality ?? "—"} />
            </div>
            <div className="stack">
              {data.today.components.map((c) => (
                <div key={c.name} className="weighted">
                  <Meter label={c.name.replace(/_/g, " ")} value={c.score} />
                  <span className="caption">
                    weight <span className="mono">{c.weight.toFixed(2)}</span>
                  </span>
                </div>
              ))}
              <span className="caption">
                Weights are normalised. Change them with{" "}
                <span className="mono">SUNNY_OS_READINESS_WEIGHTS</span> in core's settings.
              </span>
            </div>
          </Panel>
          <Panel title="Observations">
            {data.hints.length ? (
              <ul className="list loose">
                {data.hints.map((hint) => (
                  <li key={hint}>{hint}</li>
                ))}
              </ul>
            ) : (
              <Empty>Not enough data for observations.</Empty>
            )}
          </Panel>
          {/* One column, so the two short panels sit together and leave no holes. */}
          <div className="stack">
            {data.correlations.map((c) => (
              <Panel
                key={c.id}
                title={c.title}
                actions={<span className="caption">{c.days_with_data} days</span>}
              >
                {c.days_with_data ? (
                  <div className="stack">
                    <Bars rows={c.groups} max={100} format={(v) => `${v}%`} />
                    <span className="caption">{c.note}</span>
                  </div>
                ) : (
                  <Empty>No answered check-ins with matching data.</Empty>
                )}
              </Panel>
            ))}
          </div>
          <Migraines trend={data.migraine} />
          <Panel title="Trends · 90 days" className="span-all">
            <div className="charts">
              {CHARTS.map(([title, pick, format]) => (
                <LineChart
                  key={title}
                  title={title}
                  format={format}
                  points={data.days.map((d) => ({ label: shortDate(d.day), value: pick(d) }))}
                />
              ))}
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
