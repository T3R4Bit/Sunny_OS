import { type Series, type Stats, type StatsSection, unwrap } from "@sunny-os/api";
import {
  clockTime,
  compact,
  Empty,
  ErrorState,
  money,
  Panel,
  Skeleton,
  shortDate,
  weekday,
} from "@sunny-os/ui";
import { Bars, type ChartTone, LineChart } from "@sunny-os/ui/charts";
import { api } from "../lib/core";
import { useResource } from "../lib/hooks";

const TITLES: Record<string, string> = {
  sleep: "Sleep, 30 days",
  agents: "Agent runs, 30 days",
  money: "Spend by category, this month and last",
  projects: "Projects, per week",
  infra: "Infrastructure, 48 hours",
};

const formats: Record<string, (v: number) => string> = {
  h: (v) => `${v.toFixed(1)} h`,
  "%": (v) => `${Math.round(v)}%`,
  $: (v) => money(v),
};

function Charts({ series, tone = "brand" }: { series: Series[]; tone?: ChartTone }) {
  return (
    <div className="charts">
      {series.map((s) => (
        <LineChart
          key={s.id}
          title={s.label}
          tone={tone}
          {...(s.unit === "%" ? { ceiling: 100 } : {})}
          format={formats[s.unit] ?? ((v) => compact(v))}
          points={s.points.map((p) => ({
            label:
              p.day.length > 10
                ? `${weekday(p.day)} ${clockTime(p.day).replace(":00", "")}`
                : shortDate(p.day),
            value: p.value,
          }))}
        />
      ))}
    </div>
  );
}

function Projects({ series }: { series: Series[] }) {
  const names = [...new Set(series.map((s) => s.label))];
  const weeks = series[0]?.points.map((p) => p.day) ?? [];
  return (
    <div className="table-scroll">
      <table className="data">
        <thead>
          <tr>
            <th>Project (sessions · commits)</th>
            {weeks.map((w) => (
              <th key={w} className="num">
                {shortDate(w)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {names.map((name) => {
            const sessions = series.find((s) => s.id === `${name}:sessions`);
            const commits = series.find((s) => s.id === `${name}:commits`);
            return (
              <tr key={name}>
                <th scope="row">{name}</th>
                {weeks.map((w, i) => (
                  <td key={w} className="mono num">
                    {sessions?.points[i]?.value ?? 0}
                    <span className="faint"> · {commits?.points[i]?.value ?? 0}</span>
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Body({ section }: { section: StatsSection }) {
  if (section.status === "unconfigured") return <Empty>This source is not configured.</Empty>;
  if (section.status === "error") return <ErrorState title="This source is unavailable." />;
  if (section.id === "money") {
    return (
      <div className="split">
        <Bars rows={section.bars ?? []} tone="danger" format={(v) => money(v, false)} />
        <div className="group">
          <h3 className="label">Upcoming bills</h3>
          {section.bills?.length ? (
            <ul className="list">
              {section.bills.map((b) => (
                <li key={`${b.name}${b.due}`}>
                  <span className="mono faint">{shortDate(b.due)}</span>
                  <span className="grow">{b.name}</span>
                  <span className="mono num">{money(b.amount)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No bills in the next 14 days.</Empty>
          )}
        </div>
      </div>
    );
  }
  if (!section.series?.length) return <Empty>No data recorded yet.</Empty>;
  if (section.id === "projects") return <Projects series={section.series} />;
  return <Charts series={section.series} />;
}

export default function DeepStats() {
  const stats = useResource<Stats>(() => unwrap(api.GET("/api/stats")), "stats");
  if (stats.error) {
    return (
      <ErrorState title="Statistics are unavailable." onRetry={stats.reload}>
        {stats.error}
      </ErrorState>
    );
  }
  if (!stats.data) {
    return (
      <Panel>
        <Skeleton lines={8} />
      </Panel>
    );
  }
  return (
    <div className="stack">
      {stats.data.sections.map((section) => (
        <Panel key={section.id} title={TITLES[section.id] ?? section.id} className="section">
          <Body section={section} />
        </Panel>
      ))}
    </div>
  );
}
