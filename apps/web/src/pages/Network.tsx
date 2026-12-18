/** The homelab drawn as one picture, the owner's devices and logins, and how busy machines are. */
import { unwrap, type WidgetData } from "@sunny-os/api";
import {
  Button,
  Empty,
  ErrorState,
  loadTone,
  Meter,
  Panel,
  Skeleton,
  Status,
  Tag,
} from "@sunny-os/ui";
import { useEffect, useState } from "react";
import { api, report, useApp, useScope } from "../lib/core";
import { useResource } from "../lib/hooks";
import Devices from "./Devices";
import NetworkDiagram from "./NetworkDiagram";
import NetworkPanel from "./NetworkPanel";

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
  // Shared with the device list, so the picture changes with every edit there.
  const list = useResource(() => unwrap(api.GET("/api/machines")), "machines");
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
        <Panel
          title="Diagram"
          className="span-all"
          actions={
            map.data?.hosts.some((h) => h.services.some((s) => s.fixture)) && <Tag>fixture</Tag>
          }
        >
          {map.error && (
            <ErrorState title="Could not draw the network." onRetry={reload}>
              {map.error}
            </ErrorState>
          )}
          {!map.error && (!map.data || (!list.data && !list.error)) && <Skeleton lines={8} />}
          {map.data && (list.data || list.error) && (
            <NetworkDiagram
              machines={list.data?.machines ?? []}
              networks={list.data?.networks ?? []}
              hosts={map.data.hosts}
            />
          )}
        </Panel>
        <Devices list={list} onChanged={() => setChecks((n) => n + 1)} />
        <Machines />
        <NetworkPanel checks={checks} />
      </div>
    </div>
  );
}
