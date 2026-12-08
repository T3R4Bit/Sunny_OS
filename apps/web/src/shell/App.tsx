import { Boundary, Button, Skeleton } from "@sunny-os/ui";
import { type ComponentType, lazy, Suspense, useEffect, useState } from "react";
import { socket, useApp } from "../lib/core";
import { Link, useLocation } from "../lib/router";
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
const Shopping = lazy(() => import("../pages/Shopping"));
const Mail = lazy(() => import("../pages/Mail"));
const Network = lazy(() => import("../pages/Network"));
const Agents = lazy(() => import("../pages/Agents"));
const Ask = lazy(() => import("../pages/Ask"));
const Settings = lazy(() => import("../pages/Settings"));
const Kiosk = lazy(() => import("../pages/Kiosk"));
const Palette = lazy(() => import("./Palette"));

interface Entry {
  path: string;
  title: string;
  page: ComponentType;
  scope?: string;
}

const PRIMARY: Entry[] = [
  { path: "/", title: "Main Dashboard", page: Dashboard },
  { path: "/debrief", title: "Debrief", page: Debrief },
  { path: "/observer", title: "Observer", page: Observer },
];
const SECTIONS: Entry[] = [
  { path: "/ask", title: "Ask", page: Ask, scope: "chat" },
  { path: "/todos", title: "To-dos", page: Todos },
  { path: "/shopping", title: "Shopping", page: Shopping },
  { path: "/mail", title: "Mail", page: Mail, scope: "chat" },
  { path: "/alarms", title: "Alarms", page: Alarms },
  { path: "/projects", title: "Projects", page: Projects },
  { path: "/money", title: "Money", page: Money, scope: "finance:read" },
  { path: "/health", title: "Health", page: Health },
  { path: "/chats", title: "Chats", page: Chats },
  { path: "/agents", title: "Subagents", page: Agents },
  { path: "/network", title: "Network", page: Network, scope: "chat" },
];
const SETTINGS: Entry = { path: "/settings", title: "Settings", page: Settings };
const ALL = [...PRIMARY, ...SECTIONS, SETTINGS];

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
  const link = useApp((s) => s.link);
  const sleep = useApp((s) => s.sleep?.state ?? "awake");
  const fixtures = useApp((s) => s.session?.fixtures);
  const scopes = useApp((s) => s.session?.scopes);
  const current =
    ALL.find((e) => e.path !== "/" && (path === e.path || path.startsWith(`${e.path}/`))) ??
    (path === "/" ? PRIMARY[0] : undefined);
  const Page = current?.page;

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPalette((open) => !open);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  useEffect(() => {
    document.title = current ? `${current.title} · Sunny OS` : "Sunny OS";
  }, [current]);

  const item = (entry: Entry) =>
    entry.scope && !scopes?.includes(entry.scope) ? null : (
      <Link
        key={entry.path}
        to={entry.path}
        className="nav-item"
        aria-current={current?.path === entry.path ? "page" : undefined}
      >
        {entry.title}
      </Link>
    );

  return (
    <div className="shell">
      <nav className="sidebar glass" aria-label="Pages">
        <div className="brand">
          <Avatar />
          <img src="/logo-word.svg" alt="Sunny OS" width="85" height="20" />
        </div>
        {PRIMARY.map(item)}
        <div className="label nav-label">Sections</div>
        {SECTIONS.map(item)}
        <div className="nav-spacer" />
        <Button tone="ghost" className="nav-item" onClick={() => setPalette(true)}>
          Commands <kbd>Ctrl K</kbd>
        </Button>
        <div className="nav-status mono">
          <span className={link === "open" ? "faint" : "stale"}>
            {link === "open" ? "connected" : link}
          </span>
          {sleep !== "awake" && (
            <span className="tone-sunny tinted">{sleep.replace("_", " ")}</span>
          )}
          {fixtures && <span className="faint">fixture data</span>}
        </div>
        {item(SETTINGS)}
      </nav>
      <main className="content">
        <Boundary key={current?.path ?? path} name={current?.title ?? "This page"}>
          <Suspense fallback={<Loading />}>
            {Page ? (
              <Page />
            ) : (
              <div className="page">
                <p className="empty">No page at {path}.</p>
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
      <Overlays />
    </div>
  );
}
