import type { GridItem } from "@parhelion/ui";

const item = (id: string, size: "S" | "M" | "L"): GridItem => ({ id, size, hidden: false });

/** Six tall and six wide widgets: exactly one 12 by 3 screen. */
export const DESKTOP_LAYOUT: GridItem[] = [
  item("clock", "M"),
  item("sleep", "M"),
  item("agent", "L"),
  item("approvals", "L"),
  item("system", "L"),
  item("activity", "L"),
  item("events", "L"),
  item("tasks", "L"),
  item("weather", "M"),
  item("readiness", "M"),
  item("money", "M"),
  item("warren", "M"),
];

/** Nine wide widgets: exactly one 6 by 3 screen on the Pi and tablets. */
export const KIOSK_LAYOUT: GridItem[] = [
  "clock",
  "sleep",
  "weather",
  "events",
  "tasks",
  "agent",
  "approvals",
  "readiness",
  "system",
].map((id) => item(id, "M"));
