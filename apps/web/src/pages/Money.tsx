import { type Money as MoneyData, unwrap } from "@sunny-os/api";
import {
  Empty,
  ErrorState,
  money,
  Panel,
  Skeleton,
  Stat,
  shortDate,
  signed,
  Tag,
} from "@sunny-os/ui";
import { Bars } from "@sunny-os/ui/charts";
import { api, useScope } from "../lib/core";
import { useResource } from "../lib/hooks";
import { Link } from "../lib/router";

export default function Money() {
  const allowed = useScope("finance:read");
  if (!allowed) {
    return (
      <div className="page">
        <header className="page-head">
          <h1>Money</h1>
        </header>
        <Panel>
          <Empty>This device cannot read money: it lacks the finance:read scope.</Empty>
        </Panel>
      </div>
    );
  }
  return <Overview />;
}

function Overview() {
  const resource = useResource<MoneyData>(() => unwrap(api.GET("/api/money")), "money");
  const data = resource.data;
  return (
    <div className="page">
      <header className="page-head">
        <h1>Money</h1>
        <span className="row">
          <Tag>read only</Tag>
          {data && <span className="caption">Source: {data.source}</span>}
        </span>
      </header>
      {resource.error && (
        <ErrorState title="Money is unavailable." onRetry={resource.reload}>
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
            No money source is configured. {data.error}
          </Empty>
        </Panel>
      )}
      {data && data.status !== "ok" && data.status !== "unconfigured" && (
        <ErrorState title="The money source failed." onRetry={resource.reload}>
          {data.error}
        </ErrorState>
      )}
      {data?.status === "ok" && (
        <div className="columns">
          <Panel title="Accounts" className="span-all">
            <div className="stats">
              {data.accounts?.map((a) => (
                <Stat
                  key={a.id}
                  label={a.name}
                  value={money(a.balance)}
                  note={`${a.kind} · ${shortDate(a.as_of)}`}
                />
              ))}
            </div>
          </Panel>
          <Panel title="Spend by category · this month / last">
            {data.categories?.length ? (
              <Bars rows={data.categories} tone="danger" format={(v) => money(v, false)} />
            ) : (
              <Empty>No spending recorded.</Empty>
            )}
          </Panel>
          <Panel title="Unusual charges">
            {data.flags?.length ? (
              <ul className="list loose">
                {data.flags.map((f) => (
                  <li key={f.id} className="stack">
                    <div className="row">
                      <span className="mono faint">{shortDate(f.date)}</span>
                      <span className="grow strong">{f.merchant}</span>
                      <span className="mono tone-danger tinted">{money(f.amount)}</span>
                    </div>
                    <span className="caption">{f.reason}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>No unusual charges in the last 14 days.</Empty>
            )}
          </Panel>
          <Panel title="Upcoming bills · 14 days">
            {data.bills?.length ? (
              <ul className="list">
                {data.bills.map((b) => (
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
          </Panel>
          <Panel title="Subscriptions and recurring">
            {data.recurring?.length ? (
              <ul className="list">
                {data.recurring.map((r) => (
                  <li key={r.name}>
                    <span className="grow truncate">{r.name}</span>
                    <span className="caption">{r.cadence}</span>
                    <span className="mono num">{money(r.amount)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>No recurring charges detected.</Empty>
            )}
          </Panel>
          <Panel title="Investments">
            {data.holdings?.length ? (
              <div className="table-scroll">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Symbol</th>
                      <th className="num">Quantity</th>
                      <th className="num">Value</th>
                      <th className="num">Gain</th>
                    </tr>
                  </thead>
                  <tbody className="mono">
                    {data.holdings.map((h) => (
                      <tr key={h.symbol}>
                        <th scope="row" title={h.name}>
                          {h.symbol}
                        </th>
                        <td className="num">{h.quantity.toLocaleString("en-US")}</td>
                        <td className="num">{money(h.value)}</td>
                        <td className="num">
                          {h.cost_basis == null ? "—" : signed(h.value - h.cost_basis)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty>No holdings.</Empty>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}
