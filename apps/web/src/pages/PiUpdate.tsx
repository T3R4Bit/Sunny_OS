/** Asking the Pi screen to check for, or install, updates. Used in Settings and on the Pi. */
import { type Schemas, unwrap } from "@sunny-os/api";
import { ago, Button, Tag } from "@sunny-os/ui";
import { useEffect, useRef, useState } from "react";
import { api, report } from "../lib/core";
import { useNow, useResource } from "../lib/hooks";

type State = Schemas["PiUpdate"];

function summary(state: State, now: number): string {
  if (state.pending) {
    return state.online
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
  const build = useRef<string | null>(null);
  const [stale, setStale] = useState(false);
  const now = useNow(5_000);
  const pending = state.data?.pending;
  const reload = state.reload;

  useEffect(() => {
    if (!screen) return;
    void unwrap(api.GET("/api/build")).then((b) => {
      build.current = b.web;
    }, report);
  }, [screen]);

  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(reload, 5_000);
    return () => clearInterval(timer);
  }, [pending, reload]);

  const ask = async (action: "check" | "install") => {
    try {
      if (screen) {
        const latest = (await unwrap(api.GET("/api/build"))).web;
        setStale(build.current !== null && latest !== build.current);
      }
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
        <Button tone="action" disabled={!!pending} onClick={() => void ask("check")}>
          Check for update
        </Button>
        {waiting > 0 && (
          <Button disabled={!!pending} onClick={() => void ask("install")}>
            Install {waiting} update{waiting === 1 ? "" : "s"}
          </Button>
        )}
        {stale && <Button onClick={() => location.reload()}>Reload the new screen</Button>}
      </div>
      {state.data && (
        <div className="row wrap" role="status">
          <Tag tone={state.data.online ? "action" : "neutral"}>
            {state.data.online ? "updater connected" : "updater not seen"}
          </Tag>
          <span>{summary(state.data, now)}</span>
        </div>
      )}
      {state.data && waiting > 0 && (
        <span className="faint mono truncate">{state.data.packages?.join(", ")}</span>
      )}
      {state.error && <span className="tone-alert tinted">{state.error}</span>}
    </div>
  );
}
