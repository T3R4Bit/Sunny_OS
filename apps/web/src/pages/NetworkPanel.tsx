/** The machines core talks to and the devices the owner listed, grouped by how far away they are. */
import { type Schemas, unwrap } from "@sunny-os/api";
import { ErrorState, type Health, Panel, Skeleton, Status, Tag } from "@sunny-os/ui";
import { useEffect } from "react";
import { api } from "../lib/core";
import { useResource } from "../lib/hooks";

type Host = Schemas["NetworkHost"];
type ServiceStatus = Schemas["NetworkService"]["status"];

const SCOPES: [Host["scope"], string][] = [
  ["core", "Where core runs"],
  ["tailnet", "Tailnet"],
  ["lan", "Local network"],
  ["internet", "Internet"],
];
const STATES: Record<ServiceStatus, { label: string; tone: Health }> = {
  connected: { label: "connected", tone: "ok" },
  failing: { label: "failing", tone: "danger" },
  not_configured: { label: "not configured", tone: "off" },
  unchecked: { label: "not checked", tone: "warning" },
};

function HostCard({ host }: { host: Host }) {
  return (
    <li className="net-host stack" data-host={host.name}>
      <div className="row">
        <span className="grow truncate strong">{host.name}</span>
        {host.online != null && (
          <Status tone={host.online ? "ok" : "danger"}>{host.online ? "online" : "offline"}</Status>
        )}
      </div>
      {host.address && host.address !== host.name && (
        <span className="caption mono truncate">{host.address}</span>
      )}
      {host.services.length === 0 && (
        <span className="caption">
          {host.scope === "core" ? "No local folders in use." : "Nothing here that core calls."}
        </span>
      )}
      <ul className="stack">
        {host.services.map((service) => (
          <li key={`${service.id}:${service.port}`} className="row">
            <span className="grow truncate">
              {service.name}
              {service.port != null && <span className="mono faint"> :{service.port}</span>}
            </span>
            <Status tone={STATES[service.status].tone}>{STATES[service.status].label}</Status>
          </li>
        ))}
      </ul>
    </li>
  );
}

/** ``checks`` counts the checks and device changes made from this page, which the map shows. */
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
      {map.error && (
        <ErrorState title="Could not load the network map." onRetry={reload}>
          {map.error}
        </ErrorState>
      )}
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
            <p className="caption">Not on the map: {map.data.unplaced.join(", ")}.</p>
          )}
          <p className="caption">
            Drawn from core's settings, its last checks and your device list. Nothing on the network
            is scanned.
          </p>
        </div>
      )}
    </Panel>
  );
}
