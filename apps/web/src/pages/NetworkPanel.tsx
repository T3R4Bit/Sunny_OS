/** The machines core talks to, grouped by how far away they are. */
import { type Schemas, unwrap } from "@sunny-os/api";
import { Empty, Panel, Skeleton, Tag, type Tone } from "@sunny-os/ui";
import { useEffect } from "react";
import { api } from "../lib/core";
import { useResource } from "../lib/hooks";

type Host = Schemas["NetworkHost"];
type Status = Schemas["NetworkService"]["status"];

const SCOPES: [Host["scope"], string][] = [
  ["core", "Where core runs"],
  ["tailnet", "Tailnet"],
  ["lan", "Local network"],
  ["internet", "Internet"],
];
const STATES: Record<Status, { label: string; tone: Tone }> = {
  connected: { label: "connected", tone: "sunny" },
  failing: { label: "failing", tone: "alert" },
  not_configured: { label: "not configured", tone: "neutral" },
  unchecked: { label: "not checked", tone: "action" },
};

function HostCard({ host }: { host: Host }) {
  return (
    <li className="net-host stack" data-host={host.name}>
      <div className="row">
        <span className="grow truncate">{host.name}</span>
        {host.online != null && (
          <Tag tone={host.online ? "sunny" : "alert"}>{host.online ? "online" : "offline"}</Tag>
        )}
      </div>
      {host.address && host.address !== host.name && (
        <span className="mono faint truncate">{host.address}</span>
      )}
      {host.services.length === 0 && <span className="faint">No local folders in use.</span>}
      <ul className="stack">
        {host.services.map((service) => (
          <li key={`${service.id}:${service.port}`} className="row">
            <span className="grow truncate">
              {service.name}
              {service.port != null && <span className="mono faint"> :{service.port}</span>}
            </span>
            <Tag tone={STATES[service.status].tone}>{STATES[service.status].label}</Tag>
          </li>
        ))}
      </ul>
    </li>
  );
}

/** ``checks`` counts the integration checks run from this page, whose results the map shows. */
export default function NetworkPanel({ checks }: { checks: number }) {
  const map = useResource(() => unwrap(api.GET("/api/network")), "network");
  const { reload } = map;

  useEffect(() => {
    if (checks) reload();
  }, [checks, reload]);
  return (
    <Panel
      title="Network map"
      className="span-all"
      actions={map.data?.hosts.some((h) => h.services.some((s) => s.fixture)) && <Tag>fixture</Tag>}
    >
      {map.error && <Empty>{map.error}</Empty>}
      {!map.data && !map.error && <Skeleton lines={6} />}
      {map.data && (
        <div className="stack">
          <div className="netmap">
            {SCOPES.map(([scope, title]) => {
              const hosts = map.data!.hosts.filter((h) => h.scope === scope);
              if (!hosts.length) return null;
              return (
                <section key={scope} className="stack" aria-label={title}>
                  <h3 className="label">{title}</h3>
                  <ul className="stack">
                    {hosts.map((host) => (
                      <HostCard key={host.address || "core"} host={host} />
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
          {map.data.unplaced.length > 0 && (
            <p className="faint">Not on the map: {map.data.unplaced.join(", ")}.</p>
          )}
          <p className="faint">
            Drawn from core's settings and its last checks. Nothing on the network is scanned.
          </p>
        </div>
      )}
    </Panel>
  );
}
