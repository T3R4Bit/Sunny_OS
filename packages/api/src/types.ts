import type { components } from "./schema";

type S = components["schemas"];

export type Schemas = S;
export type WidgetState = S["WidgetState"];
export type SleepState = S["SleepState"];
export type SleepStateName = SleepState["state"];
export type SessionInfo = S["SessionInfo"];
export type AgentEvent = S["AgentEvent"];
export type ChatDelta = S["ChatDelta"];
export type AlertData = S["AlertData"];
export type ToolCall = S["ToolCall"];
export type ChatMessage = S["ChatMessage"];
export type ChatRow = S["ChatRow"];
export type ChatList = S["ChatList"];
export type ChatThread = S["ChatThread"];
export type ApprovalItem = S["ApprovalItem"];
export type Layout = S["Layout"];
export type LayoutItem = S["LayoutItem"];
export type ObserverSnapshot = S["ObserverSnapshot"];
export type ObserverNode = S["ObserverNode"];
export type Debrief = S["Debrief"];
export type DebriefLine = S["DebriefLine"];
export type Card = S["Card"];
export type CheckinData = S["CheckinData"];
export type Dump = S["Dump"];
export type SavedFact = S["SavedFact"];
export type FactList = S["FactList"];
export type Stats = S["Stats"];
export type StatsSection = S["StatsSection"];
export type Series = S["Series"];
export type Money = S["Money"];
export type Health = S["Health"];
export type ProjectList = S["ProjectList"];
export type ProjectDetail = S["ProjectDetail"];
export type ProjectSummary = S["ProjectSummary"];
export type FileList = S["FileList"];
export type SettingsInfo = S["SettingsInfo"];
export type SleepLog = S["SleepLog"];
export type DeviceRow = S["DeviceRow"];
export type Capability = S["Capability"];
export type NotifyOverview = S["NotifyOverview"];
export type Delivery = S["Delivery"];
export type Reminder = S["Reminder"];
export type ReminderList = S["ReminderList"];

/** Data carried by each widget key. */
export interface WidgetData {
  sleep: S["SleepState"];
  events: S["EventsData"];
  tasks: S["TasksData"];
  shopping: S["ShoppingData"];
  agent: S["AgentData"];
  approvals: S["ApprovalsData"];
  questions: S["QuestionsData"];
  readiness: S["ReadinessData"];
  weather: S["WeatherData"];
  money: S["MoneySnapshot"];
  system: S["SystemData"];
  activity: S["ActivityData"];
}
export type WidgetKey = keyof WidgetData;

/** Messages core pushes over the one WebSocket. */
export type ServerMessage =
  | {
      type: "snapshot";
      seq: number;
      data: { widgets: Record<string, WidgetState>; sleep: SleepState };
    }
  | { type: "widget"; seq: number; data: WidgetState }
  | { type: "sleep"; seq: number; data: SleepState }
  | { type: "agent"; seq: number; data: AgentEvent }
  | { type: "chat"; seq: number; data: ChatDelta }
  | { type: "alert"; seq: number; data: AlertData }
  | { type: "reminders"; seq: number; data: S["ReminderChange"] }
  | { type: "pages"; seq: number; data: S["PagesChanged"] }
  | { type: "hello" | "debrief" | "queue" | "pi" | "pong"; seq: number; data: unknown };

/** Only `type` is required of a client. */
export type ClientMessage = Pick<S["WsClientMessage"], "type"> & Partial<S["WsClientMessage"]>;
