/** Ctrl K: every page and every action. */
import { unwrap } from "@sunny-os/api";
import { Dialog, Keys } from "@sunny-os/ui";
import { useEffect, useMemo, useState } from "react";
import { api, report, resolvePending, setSleep, store, useApp } from "../lib/core";
import { goKeys } from "../lib/hotkeys";
import { navigate } from "../lib/router";

export interface Command {
  id: string;
  group: string;
  title: string;
  scope?: string;
  /** Its keyboard shortcut, shown beside it. */
  keys?: string[] | null;
  run: () => void;
}

const go = (path: string) => () => navigate(path);

export function baseCommands(): Command[] {
  const page = (title: string, path: string, scope?: string): Command => ({
    id: `page:${path}:${title.replace(/\W+/g, "-")}`,
    group: "Page",
    title,
    keys: goKeys(path),
    run: go(path),
    ...(scope ? { scope } : {}),
  });
  const action = (id: string, title: string, run: () => void, scope = "chat"): Command => ({
    id,
    group: "Action",
    title,
    run,
    scope,
  });
  const newSession = () => {
    unwrap(
      api.POST("/api/sessions", { body: { profile: "default", request_id: crypto.randomUUID() } }),
    )
      .then((made) => navigate(`/chats/${encodeURIComponent(made.id)}?profile=default`))
      .catch(report);
  };
  return [
    page("Dashboard", "/"),
    page("Debrief", "/debrief"),
    page("Observer", "/observer"),
    page("Ask", "/ask", "chat"),
    page("To-dos", "/todos"),
    page("Alarms", "/alarms"),
    page("Projects", "/projects"),
    page("New project", "/projects?new", "chat"),
    page("Money", "/money", "finance:read"),
    page("Health", "/health"),
    page("Chats", "/chats"),
    page("Subagents", "/agents"),
    page("Network", "/network", "chat"),
    page("Settings", "/settings"),
    page("Kiosk view", "/kiosk"),
    page("Morning debrief", "/debrief?mode=morning"),
    page("Night debrief", "/debrief?mode=night"),
    page("Edit dashboard layout", "/?edit=1"),
    page("Sleep log and corrections", "/settings#sleep"),
    page("Sign-ins and keys", "/settings#devices", "admin"),
    page("Notification settings", "/settings#notifications"),
    page("Integrations and connections", "/settings#connections"),
    action("sleep", "Going to bed", () => void setSleep("sleeping")),
    action("awake", "I'm awake", () => void setSleep("awake")),
    action("cant", "Can't sleep", () => void setSleep("cant_sleep")),
    action("cancel", "Cancel pending night mode", () => void resolvePending("cancel")),
    action("accept", "Accept pending sleep change", () => void resolvePending("accept")),
    action("chat", "New chat", newSession),
    action("night", "Run night jobs now", () => {
      unwrap(api.POST("/api/night/run"))
        .then(() => navigate("/debrief?mode=morning"))
        .catch(report);
    }),
  ];
}

export function matches(title: string, query: string): boolean {
  const haystack = title.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => haystack.includes(word));
}

/** What Enter does when nothing else matches: put the words to Sunny. */
export function askCommand(question: string): Command {
  return {
    id: "ask",
    group: "Ask",
    title: `Ask Sunny: ${question}`,
    scope: "chat",
    run: () => {
      store.set({ question });
      navigate("/ask");
    },
  };
}

export default function Palette({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [found, setFound] = useState<Command[]>([]);
  const scopes = useApp((s) => s.session?.scopes);

  useEffect(() => {
    let live = true;
    const chat = store.get().session?.scopes?.includes("chat");
    void Promise.allSettled([
      unwrap(api.GET("/api/projects")),
      unwrap(api.GET("/api/chats", { params: { query: { limit: 30 } } })),
    ]).then(([projects, chats]) => {
      if (!live) return;
      const out: Command[] = [];
      if (projects.status === "fulfilled") {
        for (const group of projects.value.groups) {
          for (const p of group.projects) {
            out.push({
              id: `project:${p.profile}/${p.id}`,
              group: "Project",
              title: p.name,
              run: go(`/projects/${p.profile}/${encodeURIComponent(p.id)}`),
            });
            if (chat) {
              out.push({
                id: `session:${p.profile}/${p.id}`,
                group: "Action",
                title: `New session in ${p.name}`,
                run: () => {
                  unwrap(
                    api.POST("/api/sessions", {
                      body: {
                        profile: p.profile,
                        cwd: p.path ?? null,
                        request_id: crypto.randomUUID(),
                      },
                    }),
                  )
                    .then((made) =>
                      navigate(`/chats/${encodeURIComponent(made.id)}?profile=${p.profile}`),
                    )
                    .catch(report);
                },
              });
            }
          }
        }
      }
      if (chats.status === "fulfilled") {
        for (const c of chats.value.chats) {
          out.push({
            id: `chat:${c.id}`,
            group: "Chat",
            title: c.title,
            run: go(`/chats/${encodeURIComponent(c.id)}?profile=${c.profile}`),
          });
        }
      }
      setFound(out);
    });
    return () => {
      live = false;
    };
  }, []);

  const results = useMemo(() => {
    const allowed = (c: Command) => !c.scope || scopes?.includes(c.scope);
    const text = query.trim();
    const hits = [...baseCommands(), ...found]
      .filter(allowed)
      .filter((c) => matches(`${c.title} ${c.group}`, text))
      .slice(0, 60);
    if (hits.length || !text) return hits;
    return [askCommand(text.slice(0, 500))].filter(allowed);
  }, [found, query, scopes]);
  const index = Math.min(active, Math.max(0, results.length - 1));
  const run = (command: Command | undefined) => {
    if (!command) return;
    onClose();
    command.run();
  };

  return (
    <Dialog title="Command palette" onClose={onClose} className="palette">
      <input
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-results"
        aria-label="Search pages and actions"
        aria-activedescendant={results[index] ? `cmd-${results[index].id}` : undefined}
        value={query}
        autoFocus
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : -1;
            const next = (index + step + results.length) % Math.max(1, results.length);
            setActive(next);
            document
              .getElementById(`cmd-${results[next]?.id}`)
              ?.scrollIntoView({ block: "nearest" });
          }
          if (event.key === "Enter") {
            event.preventDefault();
            run(results[index]);
          }
        }}
      />
      <div id="palette-results" className="palette-results" role="listbox">
        {results.map((command, i) => (
          <button
            type="button"
            role="option"
            id={`cmd-${command.id}`}
            key={command.id}
            aria-selected={i === index}
            tabIndex={-1}
            onPointerMove={() => setActive(i)}
            onClick={() => run(command)}
          >
            <span className="grow truncate">{command.title}</span>
            {command.keys && <Keys keys={command.keys} />}
            <span className="label">{command.group}</span>
          </button>
        ))}
        {results.length === 0 && <p className="empty">No matching page or action.</p>}
      </div>
    </Dialog>
  );
}
