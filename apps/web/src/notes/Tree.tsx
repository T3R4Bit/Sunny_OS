/** The page tree: categories, folds, links, and dragging a page to another place. */
import { Button } from "@sunny-os/ui";
import { type DragEvent, useEffect, useMemo, useState } from "react";
import { Link } from "../lib/router";
import { sections } from "./categories";
import type { PageRow } from "./model";
import { above, buildTree, canMove, nameOf, type PageNode, pageHref, shownTitle } from "./model";

const KEY = "sunny.pages.open";
const SHUT = "sunny.pages.shut";
const DRAG = "application/x-sunny-page";

function shutBefore(): Set<string> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(SHUT) ?? "null");
    if (Array.isArray(kept)) return new Set(kept.map(String));
  } catch {
    // An unreadable list only opens every category.
  }
  return new Set();
}

/** What can be done to a category from its heading. */
export type CategoryAction = "rename" | "up" | "down" | "remove";

function remembered(): Set<string> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (Array.isArray(kept)) return new Set(kept.map(String));
  } catch {
    // An unreadable list only loses which folders were open.
  }
  return new Set(["projects", "notes"]);
}

export interface Move {
  path: string;
  parent: string;
  /** The name of the page to come in front of. */
  before?: string;
  /** The category it goes to, when it lands at the top of the workspace. */
  category?: string;
}

export function Tree({
  rows,
  categories,
  current,
  writable,
  onNew,
  onMove,
  onPlace,
  onCategory,
}: {
  rows: PageRow[];
  categories: string[];
  current: string;
  writable: boolean;
  onNew: (parent: string, category?: string) => void;
  onMove: (move: Move) => void;
  /** Puts a page in a category, or in none, bringing it to the top of the workspace. */
  onPlace: (path: string, category: string) => void;
  onCategory: (name: string, action: CategoryAction) => void;
}) {
  const tree = useMemo(() => buildTree(rows), [rows]);
  const split = useMemo(() => sections(tree, categories), [tree, categories]);
  const [open, setOpen] = useState(remembered);
  const [shut, setShut] = useState(shutBefore);
  const [over, setOver] = useState<{ path: string; before: boolean } | null>(null);
  const [overSection, setOverSection] = useState<string | null>(null);
  const [dragging, setDragging] = useState("");
  // A page Sunny OS writes can still be put in a category, though nowhere else.
  const fixed = rows.find((r) => r.path === dragging)?.read_only ?? false;

  // The open page is always in sight.
  useEffect(() => {
    const folders = above(current);
    setOpen((now) => (folders.every((f) => now.has(f)) ? now : new Set([...now, ...folders])));
  }, [current]);
  useEffect(() => localStorage.setItem(KEY, JSON.stringify([...open].slice(-300))), [open]);
  useEffect(() => localStorage.setItem(SHUT, JSON.stringify([...shut].slice(-60))), [shut]);

  const toggle = (path: string) =>
    setOpen((now) => {
      const next = new Set(now);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  const target = (event: DragEvent, row: PageRow): Move | null => {
    if (!dragging || row.read_only || fixed) return null;
    const box = event.currentTarget.getBoundingClientRect();
    const before = event.clientY - box.top < box.height * 0.3;
    if (before && row.path !== dragging && !`${row.parent}/`.startsWith(`${dragging}/`)) {
      const top = row.parent ? {} : { category: row.category ?? "" };
      return { path: dragging, parent: row.parent, before: nameOf(row.path), ...top };
    }
    return canMove(dragging, row.path) ? { path: dragging, parent: row.path } : null;
  };
  const stop = () => {
    setDragging("");
    setOver(null);
    setOverSection(null);
  };

  const branch = (nodes: PageNode[], depth: number) => (
    <ul className="tree">
      {nodes.map(({ row, children }) => {
        const shown = open.has(row.path);
        const title = shownTitle(row);
        return (
          <li key={row.path}>
            <div
              className="tree-row"
              data-active={row.path === current || undefined}
              data-over={over?.path === row.path ? (over.before ? "before" : "inside") : undefined}
              data-depth={Math.min(depth, 8)}
              draggable={writable && (!row.read_only || !row.parent)}
              onDragStart={(event) => {
                event.dataTransfer.setData(DRAG, row.path);
                event.dataTransfer.effectAllowed = "move";
                setDragging(row.path);
              }}
              onDragEnd={stop}
              onDragOver={(event) => {
                // A row takes the drop or refuses it; its category's heading does not get it.
                if (dragging) event.stopPropagation();
                const move = target(event, row);
                if (!move) return setOver(null);
                event.preventDefault();
                const before = move.before !== undefined;
                if (over?.path !== row.path || over.before !== before) {
                  setOver({ path: row.path, before });
                }
              }}
              onDrop={(event) => {
                event.stopPropagation();
                const move = target(event, row);
                stop();
                if (!move) return;
                event.preventDefault();
                onMove(move);
              }}
            >
              {children.length > 0 ? (
                <button
                  type="button"
                  className="tree-fold"
                  aria-expanded={shown}
                  aria-label={`${shown ? "Close" : "Open"} ${title}`}
                  onClick={() => toggle(row.path)}
                />
              ) : (
                <span className="tree-fold" data-leaf />
              )}
              <Link
                to={pageHref(row.path)}
                className="grow truncate"
                draggable={false}
                aria-current={row.path === current ? "page" : undefined}
              >
                {row.icon && (
                  <span className="tree-icon" aria-hidden="true">
                    {row.icon}
                  </span>
                )}
                {title}
              </Link>
              {writable && !row.read_only && (
                <Button
                  tone="ghost"
                  size="sm"
                  className="tree-add"
                  aria-label={`New page in ${title}`}
                  onClick={() => onNew(row.path)}
                >
                  +
                </Button>
              )}
            </div>
            {shown && children.length > 0 && branch(children, depth + 1)}
          </li>
        );
      })}
    </ul>
  );
  // With no categories the tree is as it always was, under one heading.
  const headed = categories.length > 0;
  return (
    <>
      {split.map(({ name, nodes }, at) => {
        const closed = shut.has(name);
        const label = name || (headed ? "Other pages" : "Pages");
        if (!name && headed && !nodes.length && !dragging) return null;
        return (
          <section
            key={`category:${name}`}
            className="tree-section"
            aria-label={label}
            data-over={overSection === name || undefined}
            onDragOver={(event) => {
              if (!dragging) return;
              const row = rows.find((r) => r.path === dragging);
              // Already there, at the top of this category.
              if (row && !row.parent && (row.category ?? "") === name && categories.includes(name))
                return;
              if (row && !row.parent && !name && !categories.includes(row.category ?? "")) return;
              event.preventDefault();
              if (overSection !== name) setOverSection(name);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setOverSection(null);
              }
            }}
            onDrop={(event) => {
              if (!dragging) return;
              event.preventDefault();
              const path = dragging;
              stop();
              onPlace(path, name);
            }}
          >
            <div className="tree-head">
              <button
                type="button"
                className="tree-fold"
                aria-expanded={!closed}
                aria-label={`${closed ? "Open" : "Close"} ${label}`}
                onClick={() =>
                  setShut((now) => {
                    const next = new Set(now);
                    if (!next.delete(name)) next.add(name);
                    return next;
                  })
                }
              />
              <h2 className="label grow truncate">{label}</h2>
              {writable && name && (
                <details className="page-menu tree-menu">
                  <summary className="btn btn-ghost btn-sm" aria-label={`Change ${name}`}>
                    ...
                  </summary>
                  <div
                    className="menu-items"
                    role="menu"
                    onClick={(event) => {
                      (event.currentTarget.parentElement as HTMLDetailsElement).open = false;
                    }}
                  >
                    <Button
                      tone="ghost"
                      size="sm"
                      role="menuitem"
                      onClick={() => onCategory(name, "rename")}
                    >
                      Rename
                    </Button>
                    {at > 0 && (
                      <Button
                        tone="ghost"
                        size="sm"
                        role="menuitem"
                        onClick={() => onCategory(name, "up")}
                      >
                        Move up
                      </Button>
                    )}
                    {at < categories.length - 1 && (
                      <Button
                        tone="ghost"
                        size="sm"
                        role="menuitem"
                        onClick={() => onCategory(name, "down")}
                      >
                        Move down
                      </Button>
                    )}
                    <Button
                      tone="ghost"
                      size="sm"
                      role="menuitem"
                      onClick={() => onCategory(name, "remove")}
                    >
                      Remove category
                    </Button>
                    <p className="caption">
                      Removing it keeps its pages; they move to Other pages.
                    </p>
                  </div>
                </details>
              )}
              {writable && (
                <Button
                  tone="ghost"
                  size="sm"
                  className="tree-add"
                  aria-label={name ? `New page in ${name}` : "New page"}
                  onClick={() => onNew("", name || undefined)}
                >
                  +
                </Button>
              )}
            </div>
            {!closed &&
              (nodes.length ? (
                branch(nodes, 0)
              ) : (
                <p className="caption tree-empty">
                  {writable ? "Drag pages here, or press +." : "Nothing in it yet."}
                </p>
              ))}
          </section>
        );
      })}
    </>
  );
}
