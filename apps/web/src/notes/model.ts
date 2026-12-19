/** Rules for the workspace's pages that need no browser: the tree, addresses and link targets. */
import type { Schemas } from "@sunny-os/api";

export type PageRow = Schemas["PageRow"];

export interface PageNode {
  row: PageRow;
  children: PageNode[];
}

/** Core lists parents before what is inside them, already in the order to show. */
export function buildTree(rows: PageRow[]): PageNode[] {
  const nodes = new Map<string, PageNode>();
  const top: PageNode[] = [];
  for (const row of rows) {
    const node = { row, children: [] };
    nodes.set(row.path, node);
    (row.parent ? (nodes.get(row.parent)?.children ?? top) : top).push(node);
  }
  return top;
}

export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** Every folder above a page, from the top. */
export function above(path: string): string[] {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

const BASE = "/workspace";

export const pageHref = (path: string) =>
  path ? `${BASE}/${path.split("/").map(encodeURIComponent).join("/")}` : BASE;

/** The page an address names; empty for the workspace's own front page. */
export function pageFromUrl(pathname: string): string {
  const rest = pathname.startsWith(`${BASE}/`) ? pathname.slice(BASE.length + 1) : "";
  return rest
    .split("/")
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    })
    .join("/");
}

const DATED = /^\d{4}-\d{2}-\d{2} (?=\S)/;

/** An event page's file name starts with its day, which is shown beside the name instead. */
export const shownTitle = (row: Pick<PageRow, "title" | "event">) =>
  row.event ? row.title.replace(DATED, "") : row.title;

/** Pages to show as recent: ones the owner can write in, newest first. */
export function recent(rows: PageRow[], count: number): PageRow[] {
  return rows
    .filter((r) => !r.folder_only && !r.read_only && !r.event && nameOf(r.path) !== "__m")
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, count);
}

/** What to write between [[ and ]] for a page: its name, or its path when names clash. */
export function linkTo(row: PageRow, rows: PageRow[]): string {
  const name = nameOf(row.path).toLowerCase();
  const same = rows.filter((r) => !r.folder_only && nameOf(r.path).toLowerCase() === name);
  return same.length > 1 ? row.path : nameOf(row.path);
}

/** Whether a page may be dropped into a folder: not into itself, or where it already is. */
export function canMove(path: string, folder: string): boolean {
  return parentOf(path) !== folder && folder !== path && !`${folder}/`.startsWith(`${path}/`);
}

export interface Change {
  from: number;
  to: number;
  insert: string;
}

/** The one stretch that differs between two texts, or null when nothing does. */
export function difference(before: string, after: string): Change | null {
  if (before === after) return null;
  const most = Math.min(before.length, after.length);
  let start = 0;
  while (start < most && before[start] === after[start]) start++;
  let end = 0;
  while (end < most - start && before[before.length - 1 - end] === after[after.length - 1 - end]) {
    end++;
  }
  // Never cut a character that takes two units, such as an emoji, in half.
  const half = (text: string, at: number) => {
    const unit = text.charCodeAt(at);
    return unit >= 0xdc00 && unit <= 0xdfff;
  };
  if (half(before, start) || half(after, start)) start--;
  if (half(before, before.length - end) || half(after, after.length - end)) end--;
  return { from: start, to: before.length - end, insert: after.slice(start, after.length - end) };
}

export type QuickKind = "note" | "todo" | "event";

/** What a quickly typed line most likely is: an event with a time, a to-do with only a day. */
export const likely = (read: { start?: string | null } | null): QuickKind =>
  !read?.start ? "note" : read.start.length > 10 ? "event" : "todo";

/** Whether a project is finished, in the words used here or in the ones it came from Notion with. */
export const isDone = (row: Pick<PageRow, "status">) =>
  /^(done|completed?|archived?|cancell?ed)$/i.test(row.status ?? "");

/** Whether a project is being worked on now. */
export const isActive = (row: Pick<PageRow, "status">) =>
  /^(active|in progress|doing)$/i.test(row.status ?? "");

/** Projects to show: what is under way first, then the rest, each in the owner's own order. */
export function openProjects(rows: PageRow[]): PageRow[] {
  const open = rows.filter((r) => r.project && !isDone(r));
  return [...open.filter(isActive), ...open.filter((r) => !isActive(r))];
}
