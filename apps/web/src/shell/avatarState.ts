/** Which pose the mark takes. The first that applies wins. */
import type {
  AgentEvent,
  LinkStatus,
  SleepStateName,
  WidgetData,
  WidgetState,
} from "@sunny-os/api";

export type AvatarState =
  | "offline"
  | "approval"
  | "error"
  | "speaking"
  | "sleeping"
  | "cant-sleep"
  | "working"
  | "awake";

export const AVATAR_LABEL: Record<AvatarState, string> = {
  offline: "not connected",
  approval: "waiting for you",
  error: "something failed",
  speaking: "speaking",
  sleeping: "sleeping",
  "cant-sleep": "can't sleep",
  working: "working",
  awake: "awake",
};

/**
 * Whether a turn failed and has not been followed by anything newer. Hermes reports a failure as an
 * event only (the session goes back to idle). A new turn anywhere clears it, and so does more work
 * from the session that failed.
 */
function failed(events: AgentEvent[]): boolean {
  const carriedOn = new Set<string | null | undefined>();
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i] as AgentEvent;
    if (event.type === "session_start") return false;
    if (event.type === "tool_start" || event.type === "session_end") {
      carriedOn.add(event.session_id);
    } else if (event.type === "error" && !carriedOn.has(event.session_id)) return true;
  }
  return false;
}

export function avatarState(
  link: LinkStatus,
  sleep: SleepStateName,
  widgets: Record<string, WidgetState>,
  events: AgentEvent[],
  speaking = false,
): AvatarState {
  if (link !== "open") return "offline";
  const approvals = widgets.approvals?.data as WidgetData["approvals"] | null | undefined;
  if (approvals?.pending.length) return "approval";
  if (speaking) return "speaking";
  const agent = widgets.agent?.data as WidgetData["agent"] | null | undefined;
  const statuses = agent?.sessions.map((session) => session.status) ?? [];
  if (failed(events)) return "error";
  if (sleep === "sleeping") return "sleeping";
  if (sleep === "cant_sleep") return "cant-sleep";
  const busy = statuses.some((status) => status === "working" || status === "streaming");
  return busy ? "working" : "awake";
}
