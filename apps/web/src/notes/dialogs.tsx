/** The workspace's dialogs: a new page, moving one, categories, earlier versions and the trash. */
import { unwrap } from "@sunny-os/api";
import { ago, Button, Dialog, Empty, ErrorState, Segmented, Skeleton } from "@sunny-os/ui";
import { Markdown } from "@sunny-os/ui/markdown";
import { useMemo, useState } from "react";
import { api, confirmLink, report } from "../lib/core";
import { useResource } from "../lib/hooks";
import { navigate } from "../lib/router";
import { CATEGORY_NAME } from "./categories";
import { readWorkspace } from "./drafts";
import { canMove, type PageRow, pageHref, parentOf } from "./model";

type Kind = "page" | "project" | "database" | "recipes";

export function NewPage({
  parent,
  title: first = "",
  project,
  category: firstCategory = "",
  onClose,
}: {
  parent: string;
  title?: string;
  project?: boolean;
  /** The category a page at the top of the workspace starts in. */
  category?: string;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(first);
  const [kind, setKind] = useState<Kind>(project ? "project" : "page");
  const [template, setTemplate] = useState("");
  const [category, setCategory] = useState(firstCategory);
  const [busy, setBusy] = useState(false);
  const pages = useResource(readWorkspace, "templates");
  const templates = pages.data?.pages.filter((r) => r.path.startsWith("templates/")) ?? [];
  const categories = pages.data?.categories ?? [];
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
                  title: name || (kind === "recipes" ? "Recipes" : "Untitled"),
                  text,
                  free: !name,
                  template: template || null,
                  category: !where && category ? category : null,
                },
              }),
            );
            if (kind === "database" || kind === "recipes") {
              const starter = kind === "recipes" ? "recipes" : null;
              await unwrap(
                api.PUT("/api/pages/database", { body: { path: page.path, info: {}, starter } }),
              );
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
            placeholder={kind === "recipes" ? "Recipes" : "Untitled"}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <span className="field-hint">
            {kind === "project"
              ? "A project gets its own page, a memory page for Sunny, and room for more."
              : kind === "recipes"
                ? "A database of recipes with cuisine, meal, tags, times, servings and a rating. Each recipe starts with Ingredients and Steps."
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
              { value: "recipes", label: "Recipes" },
              { value: "project", label: "Project" },
            ]}
            onChange={setKind}
          />
        )}
        {!where && categories.length > 0 && (
          <label className="field">
            Category
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">None</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        )}
        {templates.length > 0 && kind !== "recipes" && (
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

/** A name for a new category, or a new name for one. */
export function CategoryName({
  name: first = "",
  taken,
  onSave,
  onClose,
}: {
  /** The category being renamed; empty for a new one. */
  name?: string;
  taken: (name: string) => boolean;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(first);
  const [busy, setBusy] = useState(false);
  const clean = name.trim();
  const clash = !!clean && taken(clean);
  return (
    <Dialog title={first ? `Rename ${first}` : "New category"} onClose={onClose}>
      <form
        className="stack"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!clean || clash) return;
          setBusy(true);
          try {
            await onSave(clean);
            onClose();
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
            maxLength={CATEGORY_NAME}
            placeholder="Food"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <span className="field-hint">
            {clash
              ? "There is already a category with that name."
              : "A section of the sidebar. Pages at the top of the workspace can be put in it."}
          </span>
        </label>
        <div className="actions">
          <Button type="submit" tone="primary" busy={busy} disabled={!clean || clash}>
            {first ? "Rename" : "Add"}
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Which category a page at the top of the workspace is in. A new name makes a new category. */
export function CategoryPick({
  page,
  current,
  categories,
  onPick,
  onClose,
}: {
  page: string;
  current: string;
  categories: string[];
  onPick: (category: string) => Promise<void>;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState(current);
  const [fresh, setFresh] = useState("");
  const [busy, setBusy] = useState(false);
  const picked = fresh.trim() || chosen;
  return (
    <Dialog title={`Category of ${page}`} onClose={onClose}>
      <form
        className="stack"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          try {
            await onPick(picked);
            onClose();
          } catch (error) {
            report(error);
            setBusy(false);
          }
        }}
      >
        <fieldset className="stack choices">
          <legend className="sr-only">Category</legend>
          {["", ...categories].map((c) => (
            <label key={c || "none"} className="row">
              <input
                type="radio"
                name="category"
                checked={!fresh.trim() && chosen === c}
                onChange={() => {
                  setChosen(c);
                  setFresh("");
                }}
              />
              {c || "None"}
            </label>
          ))}
        </fieldset>
        <label className="field">
          Or a new category
          <input
            type="text"
            maxLength={CATEGORY_NAME}
            placeholder="Name"
            value={fresh}
            onChange={(e) => setFresh(e.target.value)}
          />
        </label>
        <div className="actions">
          <Button type="submit" tone="primary" busy={busy} disabled={picked === current}>
            Save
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
