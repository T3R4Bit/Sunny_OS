import type { LinkStatus } from "@sunny-os/api";
import { Boundary, Button, Keys, Skeleton, Status, type Health as Tone } from "@sunny-os/ui";
import { type ComponentType, lazy, Suspense, useEffect, useRef, useState } from "react";
import { socket, useApp } from "../lib/core";
import { useMedia } from "../lib/hooks";
import { focusSearch, GO_KEYS, goKeys, MOD, useHotkeys } from "../lib/hotkeys";
import { isDesktop } from "../lib/platform";
import { Link, navigate, useLocation } from "../lib/router";
import { stopSpeaking } from "../lib/speech";
import Dashboard from "../pages/Dashboard";
import { Avatar } from "./Avatar";
import Overlays from "./Overlays";
import SignIn from "./SignIn";

const Debrief = lazy(() => import("../pages/Debrief"));
const Observer = lazy(() => import("../pages/Observer"));
const Projects = lazy(() => import("../pages/Projects"));
const Money = lazy(() => import("../pages/Money"));
const Health = lazy(() => import("../pages/Health"));
const Chats = lazy(() => import("../pages/Chats"));
const Alarms = lazy(() => import("../pages/Alarms"));
const Todos = lazy(() => import("../pages/Todos"));
const Workspace = lazy(() => import("../pages/Workspace"));
const Calendar = lazy(() => import("../pages/Calendar"));
const Shopping = lazy(() => import("../pages/Shopping"));
const Mail = lazy(() => import("../pages/Mail"));
const Network = lazy(() => import("../pages/Network"));
const Agents = lazy(() => import("../pages/Agents"));
const Ask = lazy(() => import("../pages/Ask"));
const Settings = lazy(() => import("../pages/Settings"));
const Kiosk = lazy(() => import("../pages/Kiosk"));
const Palette = lazy(() => import("./Palette"));
const Shortcuts = lazy(() => import("./Shortcuts"));
const QuickAdd = lazy(() => import("./QuickAdd"));
const StartupUpdate = lazy(() => import("./StartupUpdate"));

interface Entry {
  path: string;
  title: string;
  page: ComponentType;
  scope?: string;
}

/** The sidebar, in groups. Settings sits at the foot. */
const GROUPS: { label?: string; entries: Entry[] }[] = [
  {
    entries: [
      { path: "/", title: "Dashboard", page: Dashboard },
      { path: "/debrief", title: "Debrief", page: Debrief },
      { path: "/observer", title: "Observer", page: Observer },
    ],
  },
  {
    label: "Personal",
    entries: [
      { path: "/workspace", title: "Workspace", page: Workspace },
      { path: "/calendar", title: "Calendar", page: Calendar },
      { path: "/todos", title: "To-dos", page: Todos },
      { path: "/shopping", title: "Shopping", page: Shopping },
      { path: "/mail", title: "Mail", page: Mail, scope: "chat" },
      { path: "/alarms", title: "Alarms", page: Alarms },
      { path: "/health", title: "Health", page: Health },
      { path: "/money", title: "Money", page: Money, scope: "finance:read" },
    ],
  },
  {
    label: "Agents",
    entries: [
      { path: "/chats", title: "Chats", page: Chats },
      { path: "/projects", title: "Projects", page: Projects },
      { path: "/agents", title: "Subagents", page: Agents },
      { path: "/ask", title: "Ask", page: Ask, scope: "chat" },
    ],
  },
  {
    label: "System",
    entries: [{ path: "/network", title: "Network", page: Network, scope: "chat" }],
  },
];
const SETTINGS: Entry = { path: "/settings", title: "Settings", page: Settings };
const ALL = [...GROUPS.flatMap((g) => g.entries), SETTINGS];

const LINK: Record<LinkStatus, { label: string; tone: Tone }> = {
  open: { label: "Connected", tone: "ok" },
  connecting: { label: "Connecting", tone: "warning" },
  closed: { label: "Offline, retrying", tone: "danger" },
  unauthorized: { label: "Signed out", tone: "danger" },
};

const SLEEP: Record<string, string> = {
  sleeping: "Sleeping",
  cant_sleep: "Can't sleep",
  waking: "Waking",
};

/** Reports that someone is using this client, at most once a minute. */
function useActivity(kiosk: boolean) {
  useEffect(() => {
    let last = 0;
    const seen = () => {
      if (Date.now() - last < 60_000) return;
      last = Date.now();
      socket.activity(kiosk ? "touch" : "app");
    };
    window.addEventListener("pointerdown", seen, { passive: true });
    window.addEventListener("keydown", seen, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", seen);
      window.removeEventListener("keydown", seen);
    };
  }, [kiosk]);
}

const Loading = () => (
  <div className="page">
    <div className="panel">
      <Skeleton lines={8} />
    </div>
  </div>
);

export default function App() {
  const { path } = useLocation();
  const phase = useApp((s) => s.phase);
  const scopes = useApp((s) => s.session?.scopes);
  const kioskDevice = scopes?.includes("kiosk") ?? false;
  const kiosk = kioskDevice || path === "/kiosk" || path.startsWith("/kiosk/");
  useActivity(kiosk);

  if (phase === "signin" || phase === "setup") return <SignIn kiosk={kiosk} />;
  if (phase === "loading") return <Loading />;
  if (kiosk) {
    return (
      <Suspense fallback={<Loading />}>
        <Kiosk />
        <Overlays />
      </Suspense>
    );
  }
  return <Shell path={path} />;
}

function Shell({ path }: { path: string }) {
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const [quick, setQuick] = useState(false);
  const [menu, setMenu] = useState(false);
  // Ctrl B hides the sidebar on wide screens, for room; the choice is remembered.
  const [hidden, setHidden] = useState(() => localStorage.getItem("sunny.sidebar") === "hidden");
  const narrow = useMedia("(max-width: 760px)");
  const menuButton = useRef<HTMLButtonElement>(null);
  const nav = useRef<HTMLElement>(null);
  const link = useApp((s) => s.link);
  const sleep = useApp((s) => s.sleep?.state ?? "awake");
  const fixtures = useApp((s) => s.session?.fixtures);
  const scopes = useApp((s) => s.session?.scopes);
  const allowed = (entry: Entry) => !entry.scope || (scopes?.includes(entry.scope) ?? false);
  const current =
    ALL.find((e) => e.path !== "/" && (path === e.path || path.startsWith(`${e.path}/`))) ??
    (path === "/" ? ALL[0] : undefined);
  const Page = current?.page;
  const pages = ALL.filter(allowed);
  const writable = scopes?.includes("chat") ?? false;

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPalette((open) => !open);
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "b") {
        event.preventDefault();
        setHidden((now) => {
          localStorage.setItem("sunny.sidebar", now ? "shown" : "hidden");
          return !now;
        });
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  // Signing out leaves this shell, and Sunny with it.
  useEffect(() => stopSpeaking, []);

  const go: Record<string, () => void> = {};
  for (const page of pages) {
    const key = GO_KEYS[page.path];
    if (key) go[`g ${key}`] = () => navigate(page.path);
  }
  useHotkeys({
    ...go,
    "?": () => setHelp(true),
    ...(writable ? { c: () => setQuick(true) } : {}),
    "/": () => {
      if (!focusSearch()) setPalette(true);
    },
  });

  useEffect(() => {
    document.title = current ? `${current.title} · Sunny OS` : "Sunny OS";
  }, [current]);

  // The phone menu closes on a new page, and gives focus back to its button.
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes whenever the page changes
  useEffect(() => setMenu(false), [path]);
  useEffect(() => {
    if (!menu) return;
    nav.current?.querySelector<HTMLElement>("a, button")?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(false);
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      menuButton.current?.focus();
    };
  }, [menu]);

  const item = (entry: Entry) => {
    if (!allowed(entry)) return null;
    const keys = goKeys(entry.path);
    return (
      <Link
        key={entry.path}
        to={entry.path}
        className="nav-item"
        aria-current={current?.path === entry.path ? "page" : undefined}
      >
        <span className="truncate">{entry.title}</span>
        {keys && <Keys keys={keys} />}
      </Link>
    );
  };
  const status = LINK[link];

  return (
    <div className="shell" data-sidebar={hidden && !narrow ? "hidden" : undefined}>
      {hidden && !narrow && (
        <Button
          tone="ghost"
          size="sm"
          className="sidebar-reveal"
          onClick={() => {
            localStorage.setItem("sunny.sidebar", "shown");
            setHidden(false);
          }}
        >
          Pages <Keys keys={[MOD, "B"]} />
        </Button>
      )}
      <header className="topbar">
        <Button
          ref={menuButton}
          tone="ghost"
          aria-expanded={menu}
          aria-controls="sidebar"
          onClick={() => setMenu(!menu)}
        >
          Menu
        </Button>
        <span className="topbar-brand">
          <img src="/logo-word.svg" alt="Sunny OS" width="68" height="16" />
        </span>
        <span
          className={`topbar-status status ${status.tone === "ok" ? "" : `status-${status.tone}`}`}
        >
          {status.tone === "ok" ? <span className="sr-only">{status.label}</span> : status.label}
        </span>
        <Button tone="ghost" onClick={() => setPalette(true)}>
          Search
        </Button>
      </header>
      {narrow && menu && (
        <button
          type="button"
          className="nav-scrim"
          aria-label="Close menu"
          onClick={() => setMenu(false)}
        />
      )}
      <nav
        ref={nav}
        id="sidebar"
        className="sidebar"
        aria-label="Pages"
        data-open={menu || undefined}
        inert={narrow && !menu}
      >
        <div className="brand">
          <Avatar />
          <img src="/logo-word.svg" alt="Sunny OS" width="85" height="20" />
        </div>
        {GROUPS.map((group, i) => {
          const entries = group.entries.filter(allowed);
          if (!entries.length) return null;
          return (
            <div key={group.label ?? i} className="nav-group">
              {group.label && <div className="nav-label label">{group.label}</div>}
              {entries.map(item)}
            </div>
          );
        })}
        <div className="nav-spacer" />
        <div className="nav-status">
          <Status tone={status.tone}>{status.label}</Status>
          {sleep !== "awake" && <span className="tone-brand tinted caption">{SLEEP[sleep]}</span>}
          {fixtures && <span className="caption">Fixture data</span>}
        </div>
        <div className="nav-group">
          {writable && (
            <Button tone="ghost" className="nav-item" onClick={() => setQuick(true)}>
              <span>Quick add</span>
              <Keys keys={["C"]} />
            </Button>
          )}
          <Button tone="ghost" className="nav-item" onClick={() => setPalette(true)}>
            <span>Commands</span>
            <Keys keys={[MOD, "K"]} />
          </Button>
          <Button tone="ghost" className="nav-item" onClick={() => setHelp(true)}>
            <span>Shortcuts</span>
            <Keys keys={["?"]} />
          </Button>
          {item(SETTINGS)}
        </div>
      </nav>
      <main className="content">
        <Boundary key={current?.path ?? path} name={current?.title ?? "This page"}>
          <Suspense fallback={<Loading />}>
            {Page ? (
              <Page />
            ) : (
              <div className="page">
                <header className="page-head">
                  <h1>Not found</h1>
                </header>
                <p className="empty">
                  No page at {path}.{" "}
                  <Link to="/" className="link">
                    Go to the dashboard
                  </Link>
                </p>
              </div>
            )}
          </Suspense>
        </Boundary>
      </main>
      {palette && (
        <Suspense fallback={null}>
          <Palette onClose={() => setPalette(false)} />
        </Suspense>
      )}
      {quick && (
        <Suspense fallback={null}>
          <QuickAdd onClose={() => setQuick(false)} />
        </Suspense>
      )}
      {help && (
        <Suspense fallback={null}>
          <Shortcuts pages={pages} onClose={() => setHelp(false)} />
        </Suspense>
      )}
      {isDesktop && (
        <Suspense fallback={null}>
          <StartupUpdate />
        </Suspense>
      )}
      <Overlays />
    </div>
  );
}
