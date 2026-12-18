/** The client's whole connection to core: session, REST client, one socket and live state. */
import {
  type AgentEvent,
  type AlertData,
  type ChatDelta,
  CoreSocket,
  createClient,
  type LinkStatus,
  type Schemas,
  type ServerMessage,
  type SessionInfo,
  type SleepState,
  type SleepStateName,
  unwrap,
  type WidgetState,
} from "@sunny-os/api";
import { nameOf, pageHref } from "../notes/model";
import { cache } from "./cache";
import { desktopCredentials, isDesktop, transport } from "./platform";
import { createStore, useStore } from "./store";

export { unwrap };
export const api = createClient(window.location.origin, transport.fetcher);

/** A short message over the page. Errors stay longer and are read out at once. */
export interface Notice {
  text: string;
  tone: "info" | "error";
  /** Where a click on it leads. */
  to?: string;
  /** Something to do about it, most often to take it back. */
  action?: { label: string; run: () => void };
}

export interface AppState {
  phase: "loading" | "ready" | "signin" | "setup";
  session: SessionInfo | null;
  link: LinkStatus;
  widgets: Record<string, WidgetState>;
  sleep: SleepState | null;
  events: AgentEvent[];
  alerts: (AlertData & { id: number })[];
  /** Counts changes to alarms and reminders, so their page knows to read them again. */
  reminderRevision: number;
  /** The same for the compute queue. */
  queueRevision: number;
  /** The same for updates to the Pi screen. */
  piRevision: number;
  /** The same for workspace pages, with which ones changed last, or null when any may have. */
  pages: { revision: number; news: Schemas["PagesChanged"] | null };
  /** A question typed into the command palette, waiting for the Ask page. */
  question: string | null;
  notice: Notice | null;
  confirmUrl: string | null;
}

export const store = createStore<AppState>({
  phase: "loading",
  session: null,
  link: "connecting",
  widgets: {},
  sleep: null,
  events: [],
  alerts: [],
  reminderRevision: 0,
  queueRevision: 0,
  piRevision: 0,
  pages: { revision: 0, news: null },
  question: null,
  notice: null,
  confirmUrl: null,
});

export const useApp = <T>(select: (state: AppState) => T) => useStore(store, select);

export function useScope(scope: string): boolean {
  return useApp((s) => s.session?.scopes?.includes(scope) ?? false);
}

export const notify = (text: string, more: Notice["tone"] | Partial<Notice> = "info") =>
  store.set({
    notice: { text, tone: "info", ...(typeof more === "string" ? { tone: more } : more) },
  });
export const confirmLink = (url: string) => store.set({ confirmUrl: url });

export function report(error: unknown): void {
  notify(error instanceof Error ? error.message : "Request failed.", "error");
}

// Chat frames bypass the store: only the message being streamed re-renders.
type ChatListener = (delta: ChatDelta) => void;
const chatListeners = new Map<string, Set<ChatListener>>();

export function watchChat(sessionId: string, listener: ChatListener): () => void {
  const set = chatListeners.get(sessionId) ?? new Set();
  set.add(listener);
  chatListeners.set(sessionId, set);
  socket.watch(sessionId);
  return () => {
    set.delete(listener);
    if (!set.size) {
      chatListeners.delete(sessionId);
      socket.unwatch(sessionId);
    }
  };
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const { widgets, sleep, session } = store.get();
    void cache.put("snapshot", { widgets, sleep, session });
  }, 400);
}

let alertId = 0;
const ALERT_MS = 12_000;
/** The last three alerts, plus every alarm not yet dismissed. */
function keepAlarms(alerts: AppState["alerts"]): AppState["alerts"] {
  const recent = new Set(alerts.filter((a) => a.level !== "alarm").slice(-3));
  return alerts.filter((a) => a.level === "alarm" || recent.has(a));
}
function receive(message: ServerMessage) {
  switch (message.type) {
    case "snapshot": {
      const known = store.get().widgets;
      // A widget core has not fetched yet must not erase a cached value.
      const widgets = Object.fromEntries(
        Object.entries(message.data.widgets).map(([key, next]) => [
          key,
          next.data == null && known[key]?.data != null ? known[key]! : next,
        ]),
      );
      // Changes made while disconnected are picked up as well.
      store.set((s) => ({
        widgets,
        sleep: message.data.sleep,
        reminderRevision: s.reminderRevision + 1,
        queueRevision: s.queueRevision + 1,
        piRevision: s.piRevision + 1,
        pages: { revision: s.pages.revision + 1, news: null },
      }));
      persist();
      break;
    }
    case "widget":
      store.set((s) => ({ widgets: { ...s.widgets, [message.data.key]: message.data } }));
      persist();
      break;
    case "sleep":
      store.set({ sleep: message.data });
      persist();
      break;
    case "agent":
      store.set((s) => ({ events: [...s.events.slice(-99), message.data] }));
      break;
    case "chat":
      for (const listener of chatListeners.get(message.data.session_id) ?? []) {
        listener(message.data);
      }
      break;
    case "reminders":
      store.set((s) => ({ reminderRevision: s.reminderRevision + 1 }));
      break;
    case "queue":
      store.set((s) => ({ queueRevision: s.queueRevision + 1 }));
      break;
    case "pi":
      store.set((s) => ({ piRevision: s.piRevision + 1 }));
      break;
    case "pages":
      store.set((s) => ({
        pages: { revision: s.pages.revision + 1, news: message.data },
      }));
      announceWriting(message.data.by ?? {});
      break;
    case "alert": {
      const id = ++alertId;
      store.set((s) => ({ alerts: keepAlarms([...s.alerts, { ...message.data, id }]) }));
      // An alarm stays until it is dismissed.
      if (message.data.level !== "alarm") {
        setTimeout(
          () => store.set((s) => ({ alerts: s.alerts.filter((a) => a.id !== id) })),
          ALERT_MS,
        );
      }
      break;
    }
  }
}

const WRITING_EVERY = 120_000;
const announced = new Map<string, number>();

/** Says that an assistant is writing somewhere the owner is not looking, once in a while. */
function announceWriting(by: Record<string, string>) {
  for (const [path, who] of Object.entries(by)) {
    const to = pageHref(path);
    const said = announced.get(path) ?? 0;
    if (location.pathname === to || Date.now() - said < WRITING_EVERY) continue;
    announced.set(path, Date.now());
    store.set({ notice: { text: `${who} is writing in ${nameOf(path)}. Open`, tone: "info", to } });
  }
}

export const socket = new CoreSocket({
  open: transport.openSocket,
  onMessage: receive,
  onStatus: (link) => {
    store.set({ link });
    if (link === "unauthorized") void signedOut();
  },
});

export async function signedOut(): Promise<void> {
  socket.stop();
  await cache.clear();
  store.set({ phase: "signin", session: null, widgets: {}, sleep: null, events: [] });
}

export async function boot(kiosk: boolean): Promise<void> {
  const warm = await cache.get<Pick<AppState, "widgets" | "sleep" | "session">>("snapshot");
  if (warm?.session) {
    store.set({
      phase: "ready",
      session: warm.session,
      widgets: warm.widgets,
      sleep: warm.sleep,
    });
  }
  if (isDesktop && !(await desktopCredentials()).configured) {
    store.set({ phase: "setup" });
    return;
  }
  try {
    let session = await unwrap(api.GET("/api/auth/session"));
    if (!session.authenticated && session.fixtures) {
      session = await unwrap(
        api.POST("/api/auth/fixture-login", { body: { profile: kiosk ? "kiosk" : "web" } }),
      );
    }
    if (!session.authenticated) {
      await signedOut();
      return;
    }
    if (warm?.session && warm.session.device_id !== session.device_id) {
      await cache.clear();
      store.set({ widgets: {}, sleep: null });
    }
    store.set({ phase: "ready", session });
    persist();
    socket.start();
  } catch (error) {
    // Core unreachable: keep showing the cache and keep trying.
    if (!warm?.session) report(error);
    store.set({ link: "closed" });
    setTimeout(() => void boot(kiosk), 5000);
  }
}

export async function setSleep(target: Exclude<SleepStateName, "waking">): Promise<void> {
  const before = store.get().sleep;
  if (before) {
    store.set({
      sleep: { ...before, state: target, pending: null, dim: target === "cant_sleep" },
    });
  }
  try {
    store.set({ sleep: await unwrap(api.POST("/api/sleep/toggle", { body: { state: target } })) });
  } catch (error) {
    store.set({ sleep: before });
    report(error);
  }
}

export async function resolvePending(action: "accept" | "cancel"): Promise<void> {
  const path = action === "accept" ? "/api/sleep/pending/accept" : "/api/sleep/pending/cancel";
  try {
    store.set({ sleep: await unwrap(api.POST(path)) });
  } catch (error) {
    report(error);
  }
}

export async function toggleTask(id: string): Promise<void> {
  const state = store.get().widgets.tasks;
  if (state?.data) {
    const data = state.data as { open: { id: string }[]; done_today: { id: string }[] };
    const item = data.open.find((t) => t.id === id) ?? data.done_today.find((t) => t.id === id);
    if (item) {
      const done = data.open.includes(item);
      const without = (list: { id: string }[]) => list.filter((t) => t.id !== id);
      const moved = { ...item, done };
      store.set((s) => ({
        widgets: {
          ...s.widgets,
          tasks: {
            ...state,
            data: {
              open: done ? without(data.open) : [...data.open, moved],
              done_today: done ? [moved, ...data.done_today] : without(data.done_today),
            },
          },
        },
      }));
    }
  }
  try {
    await unwrap(api.POST("/api/tasks/{task_id}/toggle", { params: { path: { task_id: id } } }));
    const done = (state?.data as { open: { id: string; title: string }[] } | undefined)?.open.find(
      (t) => t.id === id,
    );
    // A tick in the wrong place is easily made, and the to-do then leaves the list.
    if (done) {
      const run = () => void toggleTask(id);
      notify(`Done: ${done.title}`, { action: { label: "Undo", run } });
    }
  } catch (error) {
    if (state) store.set((s) => ({ widgets: { ...s.widgets, tasks: state } }));
    report(error);
  }
}

/** Answers what an agent asked. No answers skips it. */
export async function answerQuestion(id: string, answers: string[]): Promise<void> {
  const state = store.get().widgets.questions;
  const data = state?.data as { pending: { id: string }[] } | undefined;
  if (state && data) {
    store.set((s) => ({
      widgets: {
        ...s.widgets,
        questions: { ...state, data: { pending: data.pending.filter((q) => q.id !== id) } },
      },
    }));
  }
  try {
    await unwrap(
      api.POST("/api/questions/{question_id}", {
        params: { path: { question_id: id } },
        body: { answers },
      }),
    );
  } catch (error) {
    if (state) store.set((s) => ({ widgets: { ...s.widgets, questions: state } }));
    report(error);
  }
}

export async function decideApproval(
  id: string,
  choice: "once" | "session" | "always" | "deny",
): Promise<void> {
  const state = store.get().widgets.approvals;
  const data = state?.data as { pending: { id: string }[] } | undefined;
  if (state && data) {
    store.set((s) => ({
      widgets: {
        ...s.widgets,
        approvals: { ...state, data: { pending: data.pending.filter((a) => a.id !== id) } },
      },
    }));
  }
  try {
    await unwrap(
      api.POST("/api/approvals/{approval_id}", {
        params: { path: { approval_id: id } },
        body: { choice },
      }),
    );
  } catch (error) {
    if (state) store.set((s) => ({ widgets: { ...s.widgets, approvals: state } }));
    report(error);
  }
}
