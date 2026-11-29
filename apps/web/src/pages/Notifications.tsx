/** Where each tier of notification goes, a test for each, and what was sent. */
import { type Delivery, type NotifyOverview, type Schemas, unwrap } from "@sunny-os/api";
import { Button, clockTime, Empty, Panel, Skeleton, shortDate, Tag, type Tone } from "@sunny-os/ui";
import { useState } from "react";
import { api, report, useScope } from "../lib/core";
import { useResource } from "../lib/hooks";

type Tier = Schemas["NotifyTest"]["tier"];
type ChannelId = Schemas["NotifyChannel"]["id"];

const TIERS: { id: Tier; label: string; note: string }[] = [
  { id: "info", label: "Information", note: "Agent errors." },
  { id: "important", label: "Important", note: "Approvals, alarms and reminders." },
  { id: "wake", label: "Wake up", note: "Kept for Home Assistant critical alerts." },
];

const TONES: Record<Delivery["status"], Tone> = {
  sent: "sunny",
  queued: "action",
  pending: "action",
  sending: "action",
  failed: "alert",
  rate_limited: "alert",
  unavailable: "alert",
  off: "neutral",
  cancelled: "neutral",
};

const words = (value: string) => value.replace("_", " ");

export default function Notifications() {
  const admin = useScope("admin");
  const overview = useResource<NotifyOverview>(() => unwrap(api.GET("/api/notify")), "notify");
  const [busy, setBusy] = useState(false);
  const data = overview.data;
  const name = (id: string) => data?.channels.find((c) => c.id === id)?.name ?? id;

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
      overview.reload();
    }
  };

  const route = (tier: Tier, channel: ChannelId, on: boolean) => {
    if (!data) return;
    const current = data.routes[tier];
    const next = on ? [...current, channel] : current.filter((c) => c !== channel);
    const routes = { ...data.routes, [tier]: next };
    overview.set({ ...data, routes });
    void run(() => unwrap(api.PUT("/api/notify/routes", { body: routes })));
  };

  return (
    <Panel title="Notifications" className="span-all">
      {overview.error && <Empty>{overview.error}</Empty>}
      {!data && !overview.error && <Skeleton lines={6} />}
      {data && (
        <>
          <div className="table-scroll">
            <table className="data">
              <thead>
                <tr>
                  <th>Tier</th>
                  <th>Goes to</th>
                  {admin && <th />}
                </tr>
              </thead>
              <tbody>
                {TIERS.map((tier) => (
                  <tr key={tier.id} data-tier={tier.id}>
                    <td>
                      {tier.label}
                      <div className="faint">{tier.note}</div>
                    </td>
                    <td>
                      <span className="row wrap">
                        {data.channels
                          .filter((c) => (c.id === "homeassistant") === (tier.id === "wake"))
                          .map((channel) => (
                            <label key={channel.id} className="check">
                              <input
                                type="checkbox"
                                checked={data.routes[tier.id].includes(channel.id)}
                                disabled={!admin || busy}
                                onChange={(e) => route(tier.id, channel.id, e.target.checked)}
                              />
                              <span>{channel.name}</span>
                              {channel.mode !== "real" && (
                                <Tag tone={channel.mode === "fixture" ? "action" : "neutral"}>
                                  {channel.mode === "fixture" ? "fixture" : "not configured"}
                                </Tag>
                              )}
                            </label>
                          ))}
                      </span>
                    </td>
                    {admin && (
                      <td className="right">
                        <Button
                          disabled={busy}
                          aria-label={`Send a test to the ${tier.label} tier`}
                          onClick={() =>
                            void run(() =>
                              unwrap(api.POST("/api/notify/test", { body: { tier: tier.id } })),
                            )
                          }
                        >
                          Send test
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mono faint">
            Held while sleeping, except alarms and tests. Limits:{" "}
            {data.channels
              .filter((c) => c.limit && c.window_seconds)
              .map((c) => `${c.name} ${c.limit} per ${Math.round(c.window_seconds! / 60)} min`)
              .join(" · ") || "none"}
          </p>
          <div className="row spread">
            <h3 className="label">History</h3>
            <Button onClick={overview.reload}>Refresh</Button>
          </div>
          {data.deliveries.length === 0 ? (
            <Empty>No notifications recorded.</Empty>
          ) : (
            <div className="table-scroll log">
              <table className="data">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Tier</th>
                    <th>Channel</th>
                    <th>Message</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {data.deliveries.map((d) => (
                    <tr key={d.id} data-delivery={d.status}>
                      <td className="mono">
                        {shortDate(d.created_at)} {clockTime(d.created_at)}
                      </td>
                      <td className="mono">{d.tier}</td>
                      <td className="mono">{d.channel ? name(d.channel) : "none"}</td>
                      <td>
                        {d.title}
                        <div className="faint">{d.body}</div>
                      </td>
                      <td>
                        <Tag tone={TONES[d.status]}>{words(d.status)}</Tag>
                        {d.detail && <div className="mono faint">{d.detail}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
