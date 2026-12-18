/** The workspace's dialogs: a new page, moving one, earlier versions and the trash. */
import { unwrap } from "@sunny-os/api";
import { ago, Button, Dialog, Empty, ErrorState, Segmented, Skeleton } from "@sunny-os/ui";
import { Markdown } from "@sunny-os/ui/markdown";
import { useMemo, useState } from "react";
import { api, confirmLink, report } from "../lib/core";
import { useResource } from "../lib/hooks";
import { navigate } from "../lib/router";
import { readPages } from "./drafts";
import { canMove, type PageRow, pageHref, parentOf } from "./model";

type Kind = "page" | "project" | "database";

export function NewPage({
  parent,
  title: first = "",
  project,
  onClose,
}: {
  parent: string;
  title?: string;
  project?: boolean;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(first);
  const [kind, setKind] = useState<Kind>(project ? "project" : "page");
  const [template, setTemplate] = useState("");
  const [busy, setBusy] = useState(false);
  const pages = useResource(readPages, "templates");
  const templates = pages.data?.filter((r) => r.path.startsWith("templates/")) ?? [];
  const where = kind === "project" ? "projects" : parent;
  return (
    <Dialog title={project ? "New project" : "New page"} onClose={onClose}>
      <form
        className="stack"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          try {
            const text = kind === "project" && !template ? "---\nstatus: active\n---\n" : "";
            const name = title.trim();
            const page = await unwrap(
              api.POST("/api/pages", {
                body: {
                  parent: where,
                  title: name || "Untitled",
                  text,
                  free: !name,
                  template: template || null,
                },
              }),
            );
            if (kind === "database") {
              await unwrap(api.PUT("/api/pages/database", { body: { path: page.path, info: {} } }));
            }
            onClose();
            navigate(pageHref(page.path));
          } catch (error) {
            report(error);
            setBusy(false);
          }
        }}
      >
        <label className="field">
          Name
          <input
            type="text"
            data-autofocus
            maxLength={100}
            placeholder="Untitled"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <span className="field-hint">
            {kind === "project"
              ? "A project gets its own page, a memory page for Sunny, and room for more."
              : where
                ? `In ${where}`
                : "At the top of the workspace"}
          </span>
        </label>
        {!project && (
          <Segmented
            label="Kind of page"
            value={kind}
            options={[
              { value: "page", label: "Page" },
              { value: "database", label: "Database" },
              { value: "project", label: "Project" },
            ]}
            onChange={setKind}
          />
        )}
        {templates.length > 0 && (
          <label className="field">
            Start from
            <select value={template} onChange={(e) => setTemplate(e.target.value)}>
              <option value="">An empty page</option>
              {templates.map((t) => (
                <option key={t.path} value={t.path}>
                  {t.title}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="actions">
          <Button type="submit" tone="primary" busy={busy}>
            Create
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}

export function MovePage({
  path,
  rows,
  onPick,
  onClose,
}: {
  path: string;
  rows: PageRow[];
  onPick: (parent: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const places = useMemo(
    () =>
      ["", ...rows.filter((r) => !r.read_only && !r.event).map((r) => r.path)].filter(
        (p) => canMove(path, p) && (p || "top of the workspace").toLowerCase().includes(query),
      ),
    [rows, path, query],
  );
  return (
    <Dialog title="Move to" onClose={onClose}>
      <input
        type="text"
        data-autofocus
        aria-label="Find a place"
        placeholder="Find a place"
        onChange={(e) => setQuery(e.target.value.trim().toLowerCase())}
      />
      <ul className="list picker">
        {places.slice(0, 50).map((place) => (
          <li key={place}>
            <Button tone="ghost" onClick={() => onPick(place)}>
              {place || "Top of the workspace"}
            </Button>
          </li>
        ))}
      </ul>
      {places.length === 0 && <Empty>No page matches.</Empty>}
    </Dialog>
  );
}

export function Versions({
  path,
  writable,
  onUse,
  onClose,
}: {
  path: string;
  writable: boolean;
  onUse: (text: string) => void;
  onClose: () => void;
}) {
  const list = useResource(
    () => unwrap(api.GET("/api/pages/versions", { params: { query: { path } } })),
    path,
  );
  const [picked, setPicked] = useState<number | null>(null);
  const id = picked ?? list.data?.versions[0]?.id;
  const shown = useResource(
    async () =>
      id === undefined
        ? null
        : await unwrap(
            api.GET("/api/pages/versions/{version_id}", { params: { path: { version_id: id } } }),
          ),
    `version:${id}`,
  );
  return (
    <Dialog title="Versions" onClose={onClose} className="wide">
      {list.error && <ErrorState onRetry={list.reload}>{list.error}</ErrorState>}
      {!list.data && !list.error && <Skeleton lines={4} />}
      {list.data && list.data.versions.length === 0 && (
        <Empty>No versions yet. One is kept each time the page is saved here.</Empty>
      )}
      {list.data && list.data.versions.length > 0 && (
        <div className="versions">
          <ul className="list" aria-label="Versions">
            {list.data.versions.map((v, i) => (
              <li key={v.id}>
                <Button
                  tone="ghost"
                  active={v.id === id}
                  className="version"
                  onClick={() => setPicked(v.id)}
                >
                  <span>{i === 0 ? "Now" : ago(v.saved_at)}</span>
                  <span className="caption truncate">{v.author}</span>
                </Button>
              </li>
            ))}
          </ul>
          <div className="version-text">
            {shown.data ? (
              <Markdown text={shown.data.text || "*Empty*"} onLink={confirmLink} />
            ) : (
              <Skeleton lines={5} />
            )}
          </div>
        </div>
      )}
      <div className="actions">
        {writable && shown.data && id !== list.data?.versions[0]?.id && (
          <Button tone="primary" onClick={() => onUse(shown.data!.text)}>
            Use this version
          </Button>
        )}
        <Button onClick={onClose}>Close</Button>
      </div>
    </Dialog>
  );
}

export function Trash({ writable, onClose }: { writable: boolean; onClose: () => void }) {
  const list = useResource(() => unwrap(api.GET("/api/pages/trash")), "trash");
  return (
    <Dialog title="Trash" onClose={onClose}>
      {list.error && <ErrorState onRetry={list.reload}>{list.error}</ErrorState>}
      {!list.data && !list.error && <Skeleton lines={3} />}
      {list.data?.pages.length === 0 && <Empty>The trash is empty.</Empty>}
      <ul className="list rows picker">
        {list.data?.pages.map((item) => (
          <li key={item.id}>
            <span className="grow">
              <span className="truncate">{item.title}</span>
              <span className="caption">
                {" "}
                {parentOf(item.path) || "top"} · {ago(item.trashed_at)}
                {item.pages > 1 ? ` · ${item.pages} pages` : ""}
              </span>
            </span>
            {writable && (
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    const { path } = await unwrap(
                      api.POST("/api/pages/restore", { body: { id: item.id } }),
                    );
                    onClose();
                    navigate(pageHref(path));
                  } catch (error) {
                    report(error);
                  }
                }}
              >
                Restore
              </Button>
            )}
          </li>
        ))}
      </ul>
      <p className="caption">
        Nothing here is deleted. The files stay in the vault's .trash folder.
      </p>
    </Dialog>
  );
}
