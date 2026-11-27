import { type Money as MoneyData, unwrap } from "@parhelion/api";
import { Empty, money, Panel, Skeleton, Stat, shortDate, signed, Tag } from "@parhelion/ui";
import { Bars, LineChart } from "@parhelion/ui/charts";
import { api, useScope } from "../lib/core";
import { useResource } from "../lib/hooks";

export default function Money() {
  const allowed = useScope("finance:read");
  if (!allowed) {
    return (
      <div className="page">
        <header className="page-head">
          <h1>Money</h1>
        </header>
        <Empty>This device does not have the finance:read scope.</Empty>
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
          {data && <span className="mono faint">source: {data.source}</span>}
        </span>
      </header>
      {resource.error && <Empty>Money unavailable. {resource.error}</Empty>}
      {!data && !resource.error && (
        <Panel>
          <Skeleton lines={8} />
        </Panel>
      )}
      {data && data.status !== "ok" && (
        <Panel>
          <Empty>
            {data.status === "unconfigured" ? "No money source is configured." : "Source error."}{" "}
            {data.error}
          </Empty>
        </Panel>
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
              <Bars rows={data.categories} tone="alert" format={(v) => money(v, false)} />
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
                      <span className="grow">{f.merchant}</span>
                      <span className="mono tone-alert tinted">{money(f.amount)}</span>
                    </div>
                    <span className="mono dim">{f.reason}</span>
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
                    <span className="mono">{money(b.amount)}</span>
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
                    <span className="mono faint">{r.cadence}</span>
                    <span className="mono">{money(r.amount)}</span>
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
                      <th>Quantity</th>
                      <th>Value</th>
                      <th>Gain</th>
                    </tr>
                  </thead>
                  <tbody className="mono">
                    {data.holdings.map((h) => (
                      <tr key={h.symbol}>
                        <th scope="row" title={h.name}>
                          {h.symbol}
                        </th>
                        <td>{h.quantity.toLocaleString("en-US")}</td>
                        <td>{money(h.value)}</td>
                        <td>{h.cost_basis == null ? "—" : signed(h.value - h.cost_basis)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty>No holdings.</Empty>
            )}
          </Panel>
          <Panel title="Warren trading bot">
            {data.warren ? (
              <div className="stack">
                <div className="stats">
                  <Stat
                    label="Today"
                    value={signed(data.warren.day_pnl)}
                    tone={data.warren.day_pnl < 0 ? "alert" : "neutral"}
                  />
                  <Stat label="Total" value={signed(data.warren.total_pnl)} />
                  <Stat label="Equity" value={money(data.warren.equity)} />
                </div>
                <LineChart
                  title="Equity"
                  tone="alert"
                  format={(v) => money(v, false)}
                  points={data.warren.curve.map((value, i, all) => ({
                    label: i === all.length - 1 ? "latest" : `${all.length - 1 - i} back`,
                    value,
                  }))}
                />
                <ul className="list">
                  {data.warren.positions.map((p) => (
                    <li key={p.symbol} className="mono">
                      <span className="grow">
                        {p.symbol} × {p.quantity}
                      </span>
                      <span>{money(p.market_value)}</span>
                      <span className={p.unrealized_pnl < 0 ? "tone-alert tinted" : "dim"}>
                        {signed(p.unrealized_pnl)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <Empty>Warren is not connected.</Empty>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}
