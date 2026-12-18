/** The page tree: folds, links, and dragging a page to another place. */
import { Button } from "@sunny-os/ui";
import { type DragEvent, useEffect, useMemo, useState } from "react";
import { Link } from "../lib/router";
import type { PageRow } from "./model";
import { above, buildTree, canMove, nameOf, type PageNode, pageHref, shownTitle } from "./model";

const KEY = "sunny.pages.open";
const DRAG = "application/x-sunny-page";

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
}

export function Tree({
  rows,
  current,
  writable,
  onNew,
  onMove,
}: {
  rows: PageRow[];
  current: string;
  writable: boolean;
  onNew: (parent: string) => void;
  onMove: (move: Move) => void;
}) {
  const tree = useMemo(() => buildTree(rows), [rows]);
  const [open, setOpen] = useState(remembered);
  const [over, setOver] = useState<{ path: string; before: boolean } | null>(null);
  const [dragging, setDragging] = useState("");

  // The open page is always in sight.
  useEffect(() => {
    const folders = above(current);
    setOpen((now) => (folders.every((f) => now.has(f)) ? now : new Set([...now, ...folders])));
  }, [current]);
  useEffect(() => localStorage.setItem(KEY, JSON.stringify([...open].slice(-300))), [open]);

  const toggle = (path: string) =>
    setOpen((now) => {
      const next = new Set(now);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  const target = (event: DragEvent, row: PageRow): Move | null => {
    if (!dragging || row.read_only) return null;
    const box = event.currentTarget.getBoundingClientRect();
    const before = event.clientY - box.top < box.height * 0.3;
    if (before && row.path !== dragging && !`${row.parent}/`.startsWith(`${dragging}/`)) {
      return { path: dragging, parent: row.parent, before: nameOf(row.path) };
    }
    return canMove(dragging, row.path) ? { path: dragging, parent: row.path } : null;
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
              draggable={writable && !row.read_only}
              onDragStart={(event) => {
                event.dataTransfer.setData(DRAG, row.path);
                event.dataTransfer.effectAllowed = "move";
                setDragging(row.path);
              }}
              onDragEnd={() => {
                setDragging("");
                setOver(null);
              }}
              onDragOver={(event) => {
                const move = target(event, row);
                if (!move) return setOver(null);
                event.preventDefault();
                const before = move.before !== undefined;
                if (over?.path !== row.path || over.before !== before) {
                  setOver({ path: row.path, before });
                }
              }}
              onDrop={(event) => {
                const move = target(event, row);
                setOver(null);
                setDragging("");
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
  return branch(tree, 0);
}
