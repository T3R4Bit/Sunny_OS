/** Words for the server update script's results (deploy/sunny_update.py). */
import type { Schemas } from "@sunny-os/api";
import type { Health } from "@sunny-os/ui";

export type UpdateRun = Schemas["ServerUpdateRun"];

export function seconds(value: number | null | undefined): string {
  if (value == null) return "—";
  return value < 120 ? `${Math.round(value)} s` : `${(value / 60).toFixed(1)} min`;
}

export function outcome(run: UpdateRun): string {
  const to = run.to_version || "a new version";
  const from = run.from_version || "the previous version";
  switch (run.status) {
    case "running":
      return "Updating now.";
    case "current":
      return `Up to date (${from}).`;
    case "skipped":
      return `${to} failed before; waiting for a newer version.`;
    case "updated":
      return `Updated from ${from} to ${to}.`;
    case "reverted":
      return `${to} failed (${run.error}). Back on ${from}.`;
    case "revert_failed":
      return `${to} failed, and going back to ${from} failed too.`;
    default:
      return `Stopped: ${run.error}`;
  }
}

export function tone(run: UpdateRun): Health {
  if (run.status === "revert_failed" || run.status === "error") return "danger";
  if (run.status === "reverted" || run.status === "skipped") return "warning";
  return run.status === "running" ? "off" : "ok";
}
