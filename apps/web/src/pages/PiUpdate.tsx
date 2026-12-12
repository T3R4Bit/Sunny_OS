/** Asking the Pi screen to check for, or install, updates. Used in Settings and on the Pi. */
import { type Schemas, unwrap } from "@sunny-os/api";
import { ago, Button, ErrorState, Status } from "@sunny-os/ui";
import { useEffect, useState } from "react";
import { api, report, useApp } from "../lib/core";
import { useNow, useResource } from "../lib/hooks";
import { connected, outdated, waitingOn } from "./piState";

type State = Schemas["PiUpdate"];

/** The scripts and styles this page itself asked for. */
function loadedAssets(): string[] {
  return [...document.querySelectorAll("script[src], link[href]")].map(
    (node) => node.getAttribute("src") ?? node.getAttribute("href") ?? "",
  );
}

async function newerScreen(): Promise<boolean> {
  return outdated((await unwrap(api.GET("/api/build"))).assets, loadedAssets());
}

function summary(state: State, now: number): string {
  if (state.pending && !waitingOn(state, now)) {
    return `The last ${state.pending} never finished. You can try again.`;
  }
  if (state.pending) {
    return connected(state.seen_at, now)
      ? `${state.pending === "check" ? "Checking" : "Installing"}…`
      : "Waiting for the Pi to connect.";
  }
  if (!state.finished_at) return "Not checked yet.";
  const when = ago(state.finished_at, now);
  const done = `${state.last_action} ${when === "now" ? "just now" : `${when} ago`}`;
  return `${state.ok ? "" : "Failed: "}${state.message} (${done})`;
}

/** The buttons and what came of them. `screen` is set on the Pi, which also reloads itself. */
export function PiUpdateControls({ screen = false }: { screen?: boolean }) {
  const state = useResource<State>(() => unwrap(api.GET("/api/pi/update")), "pi-update");
  const revision = useApp((s) => s.piRevision);
  const [stale, setStale] = useState(false);
  const now = useNow(5_000);
  const busy = !!state.data && waitingOn(state.data, now);
  const reload = state.reload;

  useEffect(() => {
    if (revision) reload();
  }, [revision, reload]);

  useEffect(() => {
    if (screen) void newerScreen().then(setStale, report);
  }, [screen]);

  const ask = async (action: "check" | "install") => {
    try {
      if (screen) setStale(await newerScreen());
      await unwrap(api.POST("/api/pi/update", { body: { action } }));
      reload();
    } catch (error) {
      report(error);
    }
  };

  const waiting = state.data?.waiting ?? 0;
  return (
    <div className="stack">
      <div className="row wrap">
        <Button
          tone="primary"
          busy={busy && state.data?.pending === "check"}
          disabled={busy}
          onClick={() => void ask("check")}
        >
          Check for update
        </Button>
        {waiting > 0 && (
          <Button
            busy={busy && state.data?.pending === "install"}
            disabled={busy}
            onClick={() => void ask("install")}
          >
            Install {waiting} update{waiting === 1 ? "" : "s"}
          </Button>
        )}
        {stale && <Button onClick={() => location.reload()}>Reload the new screen</Button>}
      </div>
      {state.data && (
        <div className="row wrap" role="status">
          <Status tone={connected(state.data.seen_at, now) ? "ok" : "off"}>
            {connected(state.data.seen_at, now) ? "updater connected" : "updater not seen"}
          </Status>
          <span>{summary(state.data, now)}</span>
        </div>
      )}
      {state.data && waiting > 0 && (
        <span className="caption mono truncate">{state.data.packages?.join(", ")}</span>
      )}
      {state.error && (
        <ErrorState title="Could not read the update state." onRetry={reload}>
          {state.error}
        </ErrorState>
      )}
    </div>
  );
}
