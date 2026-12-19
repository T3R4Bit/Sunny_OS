/** Ctrl K: every page and every action. */
import { unwrap } from "@sunny-os/api";
import { Dialog } from "@sunny-os/ui";
import { useEffect, useMemo, useState } from "react";
import { api, report, resolvePending, setSleep, store, useApp } from "../lib/core";
import { goKeys } from "../lib/hotkeys";
import { isDesktop } from "../lib/platform";
import { navigate } from "../lib/router";
import { pageHref, shownTitle } from "../notes/model";
import { CommandList, stepThrough } from "../workspace/CommandList";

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
    page("Workspace", "/workspace"),
    page("New page", "/workspace?new", "chat"),
    page("New project", "/workspace?new=project", "chat"),
    ...(isDesktop ? [] : [page("Import from Notion", "/workspace?import", "chat")]),
    page("Calendar", "/calendar"),
    page("New event", "/calendar?new", "chat"),
    page("To-dos", "/todos"),
    page("Shopping", "/shopping"),
    page("Mail", "/mail", "chat"),
    page("Alarms", "/alarms"),
    page("Projects", "/projects"),
    page("New code project", "/projects?new", "chat"),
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
      unwrap(api.GET("/api/pages")),
    ]).then(([projects, chats, pages]) => {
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
      if (pages.status === "fulfilled") {
        for (const row of pages.value.pages) {
          if (row.folder_only) continue;
          out.push({
            id: `note:${row.path}`,
            group: row.event ? "Event" : "Note",
            title: row.parent ? `${shownTitle(row)} · ${row.parent}` : shownTitle(row),
            run: go(pageHref(row.path)),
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
        aria-activedescendant={results[index] ? `palette-results-${results[index].id}` : undefined}
        value={query}
        autoFocus
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(event) => {
          const next = stepThrough(event.key, index, results.length);
          if (next != null) {
            event.preventDefault();
            setActive(next);
            document
              .getElementById(`palette-results-${results[next]?.id}`)
              ?.scrollIntoView({ block: "nearest" });
          }
          if (event.key === "Enter") {
            event.preventDefault();
            run(results[index]);
          }
        }}
      />
      <CommandList
        id="palette-results"
        className="palette-results"
        label="Pages and actions"
        items={results.map((command) => ({
          id: command.id,
          title: command.title,
          keys: command.keys ?? null,
          group: command.group,
        }))}
        active={index}
        onHover={setActive}
        onPick={(i) => run(results[i])}
        empty="No matching page or action."
      />
    </Dialog>
  );
}
