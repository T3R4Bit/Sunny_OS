/** What stands above a page's text: its cover, icon, name and properties. */
import { unwrap } from "@sunny-os/api";
import { Button, Dialog, Segmented } from "@sunny-os/ui";
import { useEffect, useRef, useState } from "react";
import { api, report } from "../lib/core";
import { useResource } from "../lib/hooks";
import { Cell } from "./Cell";
import { filled } from "./computed";
import { asText, type Column } from "./database";
import { nameOf, type PageRow, parentOf } from "./model";
import type { Files } from "./rich";
import type { Detail } from "./usePage";

/** Properties with a place of their own, which the list leaves out. */
const OWN = new Set([
  "icon",
  "cover",
  "font",
  "width",
  "size",
  "locked",
  "favorite",
  "start",
  "end",
  "where",
  "repeat",
  "until",
  "skip",
  // The number an imported page had in Notion.
  "notion",
]);

export const COVERS = ["ember", "dusk", "paper", "line"];
export type SetProps = (props: Record<string, string | string[] | null>) => Promise<void>;

export function Cover({ value, files }: { value: string; files: Files }) {
  const [url, setUrl] = useState("");
  const picture = value.includes(".");
  useEffect(() => {
    if (!picture) return setUrl("");
    let live = true;
    files
      .open(value)
      .then((found) => live && setUrl(found.url))
      .catch(() => live && setUrl(""));
    return () => {
      live = false;
    };
  }, [value, picture, files]);
  if (picture) return url ? <img className="cover" src={url} alt="" /> : <div className="cover" />;
  return <div className="cover" data-cover={COVERS.includes(value) ? value : "line"} />;
}

export function LookDialog({
  page,
  upload,
  setProps,
  onClose,
}: {
  page: Detail;
  upload: (file: File) => Promise<string>;
  setProps: SetProps;
  onClose: () => void;
}) {
  const props = page.props ?? {};
  const [icon, setIcon] = useState(asText(props.icon));
  const put = (next: Record<string, string | null>) => setProps(next).catch(report);
  return (
    <Dialog title="Look" onClose={onClose}>
      <div className="stack">
        <div className="field">
          <label htmlFor="page-icon">Icon</label>
          <form
            className="row"
            onSubmit={(event) => {
              event.preventDefault();
              void put({ icon: icon.trim() || null });
            }}
          >
            <input
              id="page-icon"
              type="text"
              className="icon-input"
              maxLength={16}
              placeholder="Any emoji or letter"
              value={icon}
              onChange={(e) => setIcon(e.target.value)}
            />
            <Button type="submit" size="sm">
              Use
            </Button>
            {props.icon && (
              <Button
                size="sm"
                tone="ghost"
                onClick={() => {
                  setIcon("");
                  void put({ icon: null });
                }}
              >
                Remove
              </Button>
            )}
          </form>
          <span className="field-hint">
            {/Mac|iPhone|iPad/.test(navigator.userAgent)
              ? "Control Command Space opens the emoji list."
              : "The Windows key and . open the emoji list."}
          </span>
        </div>
        <div className="field">
          <span>Cover</span>
          <div className="row wrap">
            {COVERS.map((name) => (
              <button
                key={name}
                type="button"
                className="cover-choice"
                data-cover={name}
                aria-label={`Cover ${name}`}
                aria-pressed={props.cover === name}
                onClick={() => void put({ cover: name })}
              />
            ))}
            <label className="btn btn-secondary btn-sm">
              Your own picture
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  try {
                    await setProps({ cover: await upload(file) });
                  } catch (error) {
                    report(error);
                  }
                }}
              />
            </label>
            {props.cover && (
              <Button size="sm" tone="ghost" onClick={() => void put({ cover: null })}>
                Remove
              </Button>
            )}
          </div>
        </div>
        <div className="row wrap">
          <Segmented
            label="Font"
            value={asText(props.font) || "default"}
            options={[
              { value: "default", label: "Default" },
              { value: "serif", label: "Serif" },
              { value: "mono", label: "Mono" },
            ]}
            onChange={(font) => void put({ font: font === "default" ? null : font })}
          />
          <Segmented
            label="Text size"
            value={asText(props.size) || "normal"}
            options={[
              { value: "normal", label: "Normal text" },
              { value: "small", label: "Small text" },
            ]}
            onChange={(size) => void put({ size: size === "normal" ? null : size })}
          />
          <Segmented
            label="Width"
            value={asText(props.width) || "column"}
            options={[
              { value: "column", label: "Column" },
              { value: "full", label: "Full width" },
            ]}
            onChange={(width) => void put({ width: width === "column" ? null : width })}
          />
        </div>
        <div className="actions">
          <Button onClick={onClose}>Done</Button>
        </div>
      </div>
    </Dialog>
  );
}

export function PageName({
  title,
  editable,
  fresh,
  onRename,
  onDone,
}: {
  title: string;
  editable: boolean;
  /** Just made and not named yet, so naming it comes first. */
  fresh: boolean;
  onRename: (title: string) => void;
  onDone: () => void;
}) {
  const [value, setValue] = useState(title);
  const cancelled = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (fresh) field.current?.select();
  }, [fresh]);
  if (!editable) return <p className="page-name">{title}</p>;
  return (
    <input
      ref={field}
      type="text"
      className="page-name"
      aria-label="Page name"
      maxLength={100}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          cancelled.current = true;
          setValue(title);
          event.currentTarget.blur();
        }
        if (event.key === "Enter" || event.key === "ArrowDown") {
          event.preventDefault();
          event.currentTarget.blur();
          onDone();
        }
      }}
      onBlur={() => {
        const next = value.trim();
        if (cancelled.current || !next) setValue(title);
        else if (next !== title) onRename(next);
        cancelled.current = false;
      }}
    />
  );
}

const STATUS: Column = { name: "status", kind: "select", options: ["active", "someday", "done"] };

/** The page's properties: its database's columns first, then whatever else it holds. */
export function Properties({
  page,
  rows,
  editable,
  setProps,
}: {
  page: Detail;
  rows: PageRow[];
  editable: boolean;
  setProps: SetProps;
}) {
  const parent = parentOf(page.path);
  const row = rows.find((r) => r.path === parent)?.database ?? false;
  const database = useResource(
    async () =>
      row
        ? await unwrap(api.GET("/api/pages/database", { params: { query: { path: parent } } }))
        : null,
    row ? `columns:${parent}` : "none",
  );
  const [adding, setAdding] = useState(false);
  const props = page.props ?? {};
  const columns = database.data?.info.columns ?? [];
  const known = new Set(columns.map((c) => c.name));
  const others = Object.keys(props).filter((name) => !known.has(name) && !OWN.has(name));
  if (page.project && ![...known, ...others].some((name) => name.toLowerCase() === "status")) {
    others.unshift("status");
  }
  const set = (name: string, value: string | string[] | null) =>
    void setProps({ [name]: value }).catch(report);
  const all: Column[] = [
    ...columns,
    ...others.map((name): Column => {
      if (name === "status" && page.project) return STATUS;
      return { name, kind: Array.isArray(props[name]) ? "multi" : "text", options: [] };
    }),
  ];
  const own = { created: page.created_at, edited: page.updated_at } as Record<string, string>;
  // Worked out from what stands here, so it follows a change at once.
  const held = database.data?.rows.find((r) => r.path === page.path);
  const shown =
    database.data && held
      ? filled([{ ...held, props }], database.data.info, database.data.related)[0]!.props
      : props;
  if (!all.length && !editable) return null;
  return (
    <div className="properties">
      {all.map((column) => (
        <div key={column.name} className="property">
          <span className="property-name truncate">{column.name}</span>
          <Cell
            column={column}
            value={own[column.kind ?? ""] ?? shown[column.name]}
            rows={rows}
            editable={editable}
            onChange={(value) => set(column.name, value)}
          />
        </div>
      ))}
      {editable &&
        (adding ? (
          <AddProperty
            taken={[...all.map((c) => c.name), ...OWN, "database"]}
            onAdd={(name, value) => {
              setAdding(false);
              set(name, value);
            }}
            onClose={() => setAdding(false)}
          />
        ) : (
          <Button size="sm" tone="ghost" className="property-add" onClick={() => setAdding(true)}>
            Add a property
          </Button>
        ))}
    </div>
  );
}

function AddProperty({
  taken,
  onAdd,
  onClose,
}: {
  taken: string[];
  onAdd: (name: string, value: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const used = taken.some((t) => t.toLowerCase() === name.trim().toLowerCase());
  return (
    <form
      className="row wrap"
      onSubmit={(event) => {
        event.preventDefault();
        onAdd(name.trim(), value.trim());
      }}
    >
      <input
        type="text"
        // biome-ignore lint/a11y/noAutofocus: the field opens because its button was pressed
        autoFocus
        aria-label="Property name"
        placeholder="Name"
        maxLength={40}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <input
        type="text"
        aria-label="Property value"
        placeholder="Value"
        maxLength={2000}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <Button type="submit" size="sm" disabled={!name.trim() || !value.trim() || used}>
        Add
      </Button>
      <Button size="sm" tone="ghost" onClick={onClose}>
        Cancel
      </Button>
      {used && <span className="caption">That name is taken.</span>}
    </form>
  );
}

export const titleOf = (path: string) =>
  nameOf(path) === "__m" ? `Memory of ${nameOf(parentOf(path))}` : nameOf(path);
