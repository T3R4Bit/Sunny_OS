/** Which pose the mark takes. The first that applies wins. */
import type { LinkStatus, SleepStateName, WidgetData, WidgetState } from "@sunny-os/api";

export type AvatarState =
  | "offline"
  | "approval"
  | "error"
  | "sleeping"
  | "cant-sleep"
  | "working"
  | "awake";

export const AVATAR_LABEL: Record<AvatarState, string> = {
  offline: "not connected",
  approval: "waiting for you",
  error: "something failed",
  sleeping: "sleeping",
  "cant-sleep": "can't sleep",
  working: "working",
  awake: "awake",
};

export function avatarState(
  link: LinkStatus,
  sleep: SleepStateName,
  widgets: Record<string, WidgetState>,
): AvatarState {
  if (link !== "open") return "offline";
  const approvals = widgets.approvals?.data as WidgetData["approvals"] | null | undefined;
  if (approvals?.pending.length) return "approval";
  const agent = widgets.agent?.data as WidgetData["agent"] | null | undefined;
  const statuses = agent?.sessions.map((session) => session.status) ?? [];
  if (statuses.includes("error")) return "error";
  if (sleep === "sleeping") return "sleeping";
  if (sleep === "cant_sleep") return "cant-sleep";
  return statuses.includes("working") ? "working" : "awake";
}
