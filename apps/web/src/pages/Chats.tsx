/**
 * The Sunny workspace. The conversation takes the canvas; a drawer holds context, agents, memory and
 * history; a side pane opens only when a reply makes something worth seeing on its own.
 */
import { type ApprovalItem, type ChatList, unwrap, type WidgetData } from "@sunny-os/api";
import { ago, Button, Keys } from "@sunny-os/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { VoiceControl } from "../components/Listen";
import { api, report, store, useApp, useScope } from "../lib/core";
import { useMedia, useResource } from "../lib/hooks";
import { MOD, useHotkeys } from "../lib/hotkeys";
import { Link, navigate, useLocation } from "../lib/router";
import { isSpeaking, stopSpeaking, toggleReading, useSpeaking, useVoiceInfo } from "../lib/speech";
import { useStore } from "../lib/store";
import { ArtifactPane } from "../workspace/ArtifactPane";
import { chatReading } from "../workspace/aloud";
import { ChatTitle, MoveDialog } from "../workspace/ChatActions";
import { handOver, useConversation } from "../workspace/conversation";
import { Drawer, type DrawerTab } from "../workspace/Drawer";
import { type Artifact, assistantState, type StateView } from "../workspace/model";
import { Omnibar } from "../workspace/Omnibar";
import { StateBadge, StateEdge } from "../workspace/StateBadge";
import { Thread } from "../workspace/Thread";
import { SplitButton } from "./ChatSplit";
import { ChatModel } from "./ModelPicker";

const DRAWER_KEY = "sunny.workspace.drawer";

/** Approvals and sessions at work, from the socket; nothing here polls. */
function useAmbient(current: string | null) {
  const approvals = useApp((s) => s.widgets.approvals?.data) as
    | { pending: ApprovalItem[] }
    | undefined;
  const asked = useApp((s) => s.widgets.questions?.data) as
    | WidgetData["questions"]
    | null
    | undefined;
  const agent = useApp((s) => s.widgets.agent?.data) as WidgetData["agent"] | null | undefined;
  const pending = approvals?.pending ?? [];
  const busy = (agent?.sessions ?? []).filter(
    (s) => s.id !== current && (s.status === "working" || s.status === "streaming"),
  );
  return {
    pending,
    mine: pending.filter((a) => a.session_id === current),
    questions: (asked?.pending ?? []).filter((q) => q.session_id === current),
    asking: asked?.pending ?? [],
    background: busy.length,
  };
}

/** A message typed or dictated before its chat exists. */
type First = { text: string; attachments: string[]; spoken: boolean };

export default function Chats() {
  const { path, query } = useLocation();
  const selected = path.startsWith("/chats/") ? decodeURIComponent(path.slice(7)) : null;
  const profile = query.get("profile") ?? "default";
  const writable = useScope("chat");
  const wide = useMedia("(min-width: 1280px)");
  const [drawer, setDrawer] = useState(() => {
    const saved = localStorage.getItem(DRAWER_KEY);
    return saved ? saved === "open" : innerWidth >= 1280;
  });
  const [tab, setTab] = useState<DrawerTab>(selected ? "context" : "history");
  const [artifact, setArtifact] = useState<Artifact | null>(null);
  const [term, setTerm] = useState("");
  const [creating, setCreating] = useState(false);
  const { hears, speaks } = useVoiceInfo();
  const list = useResource<ChatList>(
    () => unwrap(api.GET("/api/chats", { params: { query: { q: term, limit: 100 } } })),
    `chats:${term}`,
  );

  const toggleDrawer = useCallback((open?: boolean) => {
    setDrawer((current) => {
      const next = open ?? !current;
      localStorage.setItem(DRAWER_KEY, next ? "open" : "closed");
      return next;
    });
  }, []);

  // A new chat closes whatever was open beside the last one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes on a change of chat
  useEffect(() => setArtifact(null), [selected]);

  // Ctrl . shows or hides the drawer; Escape closes the side pane.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === ".") {
        event.preventDefault();
        toggleDrawer();
      } else if (event.key === "Escape" && !document.querySelector("dialog[open]")) {
        const target = event.target as HTMLElement;
        if (target.closest?.("textarea, input, select")) return;
        setArtifact(null);
        if (!wide) toggleDrawer(false);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [toggleDrawer, wide]);

  const open = (next: Artifact) => {
    setArtifact(next);
    // Side by side needs the room the drawer takes.
    if (wide) setDrawer(false);
  };

  const create = async (first?: First) => {
    if (creating) return false;
    setCreating(true);
    try {
      const made = await unwrap(
        api.POST("/api/sessions", {
          body: { profile: "default", request_id: crypto.randomUUID() },
        }),
      );
      if (first) handOver(made.id, first.text, first.attachments, first.spoken);
      navigate(`/chats/${encodeURIComponent(made.id)}?profile=default`);
      list.reload();
      return true;
    } catch (error) {
      report(error);
      return false;
    } finally {
      setCreating(false);
    }
  };
  useHotkeys({ n: () => void create() }, writable);

  const newChat = writable && (
    <Button busy={creating} onClick={() => void create()}>
      New chat <Keys keys={["N"]} />
    </Button>
  );

  // While the drawer is open it has its own Hide button, so the header stays short.
  const drawerToggle = !drawer && (
    <Button
      tone="ghost"
      size="sm"
      aria-expanded={false}
      aria-controls="workspace-drawer"
      onClick={() => toggleDrawer(true)}
    >
      Context <Keys keys={[MOD, "."]} />
    </Button>
  );

  const shared = {
    profile,
    writable,
    hears,
    speaks,
    drawer,
    drawerToggle,
    onOpen: open,
    onNew: create,
    drawerProps: {
      tab,
      onTab: setTab,
      list,
      term,
      onTerm: setTerm,
      newChat,
      onOpen: open,
      onClose: () => toggleDrawer(false),
    },
  };

  return (
    <div
      className="workspace"
      data-drawer={drawer || undefined}
      data-artifact={artifact ? "" : undefined}
    >
      <h1 className="sr-only">Chats</h1>
      {selected ? (
        <ChatCanvas key={`${profile}:${selected}`} id={selected} list={list} {...shared} />
      ) : (
        <IdleCanvas list={list} {...shared} />
      )}
      {artifact && <ArtifactPane artifact={artifact} onClose={() => setArtifact(null)} />}
      {drawer && !wide && (
        <button
          type="button"
          className="drawer-scrim"
          aria-label="Close the context drawer"
          onClick={() => toggleDrawer(false)}
        />
      )}
    </div>
  );
}

type Shared = {
  profile: string;
  writable: boolean;
  hears: boolean;
  speaks: boolean;
  drawer: boolean;
  drawerToggle: React.ReactNode;
  onOpen: (artifact: Artifact) => void;
  onNew: (first?: First) => Promise<boolean>;
  drawerProps: Omit<React.ComponentProps<typeof Drawer>, "chat" | "onMove">;
  list: ReturnType<typeof useResource<ChatList>>;
};

function useFocusComposer() {
  const field = useRef<HTMLTextAreaElement>(null);
  // "/" from anywhere on the page goes to the composer.
  useHotkeys({ "/": () => field.current?.focus() });
  return field;
}

function ChatCanvas({
  id,
  profile,
  writable,
  hears,
  speaks,
  drawer,
  drawerToggle,
  onOpen,
  onNew,
  drawerProps,
  list,
}: Shared & { id: string }) {
  const conversation = useConversation(id, profile);
  const { thread, live, running, failed, send, stop } = conversation;
  const link = useApp((s) => s.link);
  const ambient = useAmbient(id);
  const [listening, setListening] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  const [splitRequest, setSplitRequest] = useState(0);
  const [modelRequest, setModelRequest] = useState(0);
  const field = useFocusComposer();
  const liveState = useLiveState(live);
  const speaking = useSpeaking((s) => s.sounding && s.key === chatReading(id));
  const view: StateView = assistantState({
    link,
    listening,
    live: liveState,
    speaking,
    waiting: ambient.mine.length + ambient.questions.length,
    failed,
    background: ambient.background,
  });
  const title =
    thread.data?.chat.title ?? list.data?.chats.find((c) => c.id === id)?.title ?? "Chat";

  // L reads the last reply, or stops whatever is being said.
  const last = conversation.messages.findLast((m) => m.role === "assistant" && m.text);
  const listen = () => {
    if (isSpeaking()) stopSpeaking();
    else if (last) toggleReading(`message:${last.id}`, last.text ?? "");
  };
  useHotkeys({ l: listen }, speaks);

  const command = (name: string, rest: string) => {
    if (name === "new") void onNew();
    else if (name === "ask") {
      store.set({ question: rest });
      navigate("/ask");
    } else if (name === "split") setSplitRequest((n) => n + 1);
    else if (name === "model") setModelRequest((n) => n + 1);
    else if (name === "rename") setRenaming(true);
    else if (name === "move") setMoving(true);
    else if (name === "stop" && running) stop();
  };

  return (
    <>
      <section className="canvas" aria-label="Conversation">
        <StateEdge view={view} />
        <header className="canvas-head">
          <ChatTitle
            id={id}
            profile={profile}
            title={title}
            editing={renaming}
            writable={writable}
            onEditing={setRenaming}
            onSaved={(next) => {
              thread.set((d) => (d ? { ...d, chat: { ...d.chat, title: next } } : d));
              list.reload();
            }}
          />
          <StateBadge view={view} />
          <span className="grow" />
          <div className="row canvas-actions">
            <VoiceControl />
            {running && writable && (
              <Button tone="danger" size="sm" onClick={stop}>
                Stop
              </Button>
            )}
            {writable && thread.data && (
              <ChatModel
                id={id}
                profile={profile}
                model={thread.data.model ?? ""}
                openRequest={modelRequest}
              />
            )}
            {writable && thread.data && !thread.data.parent && conversation.messages.length > 0 && (
              <SplitButton
                id={id}
                profile={profile}
                openRequest={splitRequest}
                onSplit={(made) => {
                  thread.set((current) => {
                    if (!current) return current;
                    const known = new Set(made.map((chat) => chat.id));
                    const kept = (current.children ?? []).filter((chat) => !known.has(chat.id));
                    return { ...current, children: [...kept, ...made] };
                  });
                  list.reload();
                }}
              />
            )}
            {drawerToggle}
          </div>
        </header>
        <Thread
          conversation={conversation}
          approvals={ambient.mine}
          questions={ambient.questions}
          speaks={speaks}
          onOpen={onOpen}
        />
        {writable && (
          <div className="omnibar-dock">
            <Omnibar
              inChat
              field={field}
              disabled={!thread.data}
              voice={hears}
              draft={conversation.restore}
              onListening={setListening}
              placeholder="Message Sunny. / for commands, @ attaches a server file."
              onSend={send}
              onCommand={command}
            />
          </div>
        )}
      </section>
      {drawer && (
        <Drawer
          {...drawerProps}
          chat={{ id, profile, thread: thread.data }}
          onMove={() => setMoving(true)}
        />
      )}
      {moving && <MoveDialog id={id} profile={profile} onClose={() => setMoving(false)} />}
    </>
  );
}

/** Just enough of the live turn for the state badge, so streamed text does not redraw the page. */
function useLiveState(live: ReturnType<typeof useConversation>["live"]) {
  const active = useStore(live, (s) => s.active);
  const writing = useStore(live, (s) => s.text.length > 0);
  const tool = useStore(live, (s) => s.tools.find((t) => t.status === "running") ?? null);
  return { active, text: writing ? "…" : "", tools: tool ? [tool] : [] };
}

function IdleCanvas({ writable, hears, drawer, drawerToggle, onNew, drawerProps, list }: Shared) {
  const link = useApp((s) => s.link);
  const ambient = useAmbient(null);
  const [listening, setListening] = useState(false);
  const field = useFocusComposer();
  const view = assistantState({
    link,
    listening,
    live: { active: false, text: "", tools: [] },
    waiting: 0,
    failed: false,
    background: ambient.background,
  });
  const recent = list.data?.chats.slice(0, 3) ?? [];
  const facts = [
    ambient.pending.length &&
      `${ambient.pending.length} ${ambient.pending.length === 1 ? "approval" : "approvals"} waiting`,
    ambient.asking.length &&
      `${ambient.asking.length} ${ambient.asking.length === 1 ? "question" : "questions"} for you`,
    ambient.background &&
      `${ambient.background} ${ambient.background === 1 ? "session" : "sessions"} working`,
  ].filter(Boolean);

  return (
    <>
      <section className="canvas" aria-label="New conversation">
        <StateEdge view={view} />
        <header className="canvas-head">
          <h2 className="canvas-title">New chat</h2>
          <StateBadge view={view} />
          <span className="grow" />
          <VoiceControl />
          {drawerToggle}
        </header>
        <div className="idle">
          <div className="idle-inner stagger">
            {writable ? (
              <Omnibar
                inChat={false}
                field={field}
                voice={hears}
                onListening={setListening}
                placeholder="Ask Sunny anything. / for commands, @ attaches a server file."
                onSend={(text, attachments, spoken) => onNew({ text, attachments, spoken })}
                onCommand={(name, rest) => {
                  if (name === "new") void onNew();
                  if (name === "ask") {
                    store.set({ question: rest });
                    navigate("/ask");
                  }
                }}
              />
            ) : (
              <p className="empty">This device cannot start chats: it lacks the chat scope.</p>
            )}
            {facts.length > 0 && <p className="caption idle-facts">{facts.join(" · ")}</p>}
            {recent.length > 0 && (
              <nav className="idle-recent" aria-label="Recent chats">
                <h3 className="label">Recent</h3>
                {recent.map((chat) => (
                  <Link
                    key={chat.id}
                    className="idle-chat"
                    to={`/chats/${encodeURIComponent(chat.id)}?profile=${chat.profile}`}
                  >
                    <span className="truncate">{chat.title}</span>
                    <span className="caption">{ago(chat.last_active)}</span>
                  </Link>
                ))}
              </nav>
            )}
          </div>
        </div>
      </section>
      {drawer && <Drawer {...drawerProps} chat={null} onMove={() => {}} />}
    </>
  );
}
