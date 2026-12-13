/** The network drawn around core, the owner's devices and logins, and how busy machines are. */
import { type Schemas, unwrap, type WidgetData } from "@sunny-os/api";
import { Button, Empty, ErrorState, loadTone, Meter, Panel, Skeleton, Status } from "@sunny-os/ui";
import { useEffect, useState } from "react";
import { api, report, useApp, useScope } from "../lib/core";
import { useResource } from "../lib/hooks";
import Devices from "./Devices";
import NetworkPanel from "./NetworkPanel";

type Host = Schemas["NetworkHost"];

const WIDTH = 720;
const HEIGHT = 380;
const RADIUS = { x: 270, y: 145 };

function health(host: Host): "good" | "bad" | "unknown" {
  if (host.online === false || host.services.some((s) => s.status === "failing")) return "bad";
  if (host.online || host.services.some((s) => s.status === "connected")) return "good";
  return "unknown";
}

const short = (text: string) => (text.length > 22 ? `${text.slice(0, 21)}…` : text);

/** Core in the middle, everything it talks to around it. */
function Diagram({ hosts }: { hosts: Host[] }) {
  const core = hosts.find((h) => h.scope === "core");
  const others = hosts.filter((h) => h !== core);
  const centre = { x: WIDTH / 2, y: HEIGHT / 2 };
  const placed = others.map((host, i) => {
    const angle = (2 * Math.PI * i) / others.length - Math.PI / 2;
    return {
      host,
      x: centre.x + RADIUS.x * Math.cos(angle),
      y: centre.y + RADIUS.y * Math.sin(angle),
    };
  });
  const label = placed.map((p) => `${p.host.name} ${health(p.host)}`).join(", ");
  return (
    <svg
      className="net-diagram"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label={`Core connected to ${label || "nothing yet"}`}
    >
      {placed.map(({ host, x, y }) => (
        <line
          key={host.address}
          className="net-link"
          data-health={health(host)}
          data-scope={host.scope}
          x1={centre.x}
          y1={centre.y}
          x2={x}
          y2={y}
        />
      ))}
      {[...placed, ...(core ? [{ host: core, ...centre }] : [])].map(({ host, x, y }) => (
        <g key={host.address || "core"} className="net-node" data-health={health(host)}>
          <title>
            {`${host.name}: ${host.services.map((s) => s.name).join(", ") || "nothing core calls"}`}
          </title>
          <circle cx={x} cy={y} r={host.scope === "core" ? 16 : 9} />
          <text x={x} y={y + (host.scope === "core" ? 32 : 24)}>
            {short(host.scope === "core" ? "Sunny core" : host.name)}
          </text>
        </g>
      ))}
    </svg>
  );
}

function Machines() {
  const state = useApp((s) => s.widgets.system);
  const data = state?.data as WidgetData["system"] | null | undefined;
  return (
    <Panel title="Machines" className="span-all">
      {!data ? (
        state?.error ? (
          <ErrorState title="Machine reports are unavailable.">{state.error}</ErrorState>
        ) : (
          <Empty>
            No machine reports yet. Add machines with{" "}
            <span className="mono">SUNNY_OS_METRICS_TARGETS</span> in core's settings.
          </Empty>
        )
      ) : (
        <div className="netmap">
          {data.hosts.map((host) => (
            <section key={host.name} className="net-host stack" aria-label={host.name}>
              <div className="row spread">
                <span className="truncate">{host.name}</span>
                <Status tone={host.online ? "ok" : "danger"}>
                  {host.online ? "online" : "offline"}
                </Status>
              </div>
              {host.cpu != null && <Meter label="CPU" value={host.cpu} tone={loadTone(host.cpu)} />}
              {host.ram != null && <Meter label="RAM" value={host.ram} tone={loadTone(host.ram)} />}
              {host.disk != null && (
                <Meter label="Disk" value={host.disk} tone={loadTone(host.disk)} />
              )}
              {host.gpu != null && <Meter label="GPU" value={host.gpu} tone={loadTone(host.gpu)} />}
              {host.gpu_mem != null && (
                <Meter label="VRAM" value={host.gpu_mem} tone={loadTone(host.gpu_mem)} />
              )}
              {host.gpu_temp != null && <span className="mono faint">GPU {host.gpu_temp}°C</span>}
            </section>
          ))}
        </div>
      )}
    </Panel>
  );
}

export default function Network() {
  const [checks, setChecks] = useState(0);
  const [busy, setBusy] = useState(false);
  const admin = useScope("admin");
  const map = useResource(() => unwrap(api.GET("/api/network")), "network-diagram");
  const { reload } = map;
  useEffect(() => {
    if (checks) reload();
  }, [checks, reload]);
  return (
    <div className="page">
      <header className="page-head">
        <h1>Network</h1>
        {admin && (
          <Button
            busy={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await unwrap(api.POST("/api/capabilities/check"));
                setChecks((n) => n + 1);
              } catch (error) {
                report(error);
              } finally {
                setBusy(false);
              }
            }}
          >
            Check now
          </Button>
        )}
      </header>
      <div className="columns">
        <Panel title="Connections" className="span-all">
          {map.error && (
            <ErrorState title="Could not draw the network." onRetry={reload}>
              {map.error}
            </ErrorState>
          )}
          {!map.data && !map.error && <Skeleton lines={8} />}
          {map.data && <Diagram hosts={map.data.hosts} />}
        </Panel>
        <Devices onChanged={() => setChecks((n) => n + 1)} />
        <Machines />
        <NetworkPanel checks={checks} />
      </div>
    </div>
  );
}
