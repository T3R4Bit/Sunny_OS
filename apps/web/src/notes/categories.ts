/**
 * The sidebar's categories: sections that the pages at the top of the workspace are sorted into.
 * Core keeps them in the top folder's contents file; these are the rules for changing them.
 */
import type { Schemas } from "@sunny-os/api";
import { nameOf, type PageNode, type PageRow } from "./model";

export type Layout = Schemas["Category"][];

export const CATEGORY_LIMIT = 40;
export const CATEGORY_NAME = 40;

/** Every category with the names at the top that are in it, as core lists them. */
export function layoutOf(rows: PageRow[], categories: string[]): Layout {
  return categories.map((name) => ({
    name,
    pages: rows.filter((r) => !r.parent && r.category === name).map((r) => nameOf(r.path)),
  }));
}

export interface Section {
  /** Empty for the pages that are in no category. */
  name: string;
  nodes: PageNode[];
}

/** The top of the tree split into the categories, in their order, then what is in none. */
export function sections(tree: PageNode[], categories: string[]): Section[] {
  const known = new Set(categories);
  return [
    ...categories.map((name) => ({ name, nodes: tree.filter((n) => n.row.category === name) })),
    { name: "", nodes: tree.filter((n) => !known.has(n.row.category ?? "")) },
  ];
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether another category already has this name. */
export const taken = (layout: Layout, name: string, except = "") =>
  layout.some((c) => same(c.name, name) && c.name !== except);

/** The layout with a page in a category, or in none for an empty one. */
export function placed(layout: Layout, page: string, category: string): Layout {
  const out = layout.map((c) => ({ ...c, pages: (c.pages ?? []).filter((p) => !same(p, page)) }));
  const into = out.find((c) => c.name === category);
  if (into) into.pages.push(page);
  else if (category.trim()) out.push({ name: category.trim(), pages: [page] });
  return out;
}

export const added = (layout: Layout, name: string): Layout =>
  taken(layout, name) ? layout : [...layout, { name: name.trim(), pages: [] }];

export const renamed = (layout: Layout, old: string, name: string): Layout =>
  layout.map((c) => (c.name === old ? { ...c, name: name.trim() } : c));

/** The layout without a category. Its pages go back to being in none. */
export const removed = (layout: Layout, name: string): Layout =>
  layout.filter((c) => c.name !== name);

/** The layout with a category one place earlier or later. */
export function shifted(layout: Layout, name: string, by: -1 | 1): Layout {
  const at = layout.findIndex((c) => c.name === name);
  const to = at + by;
  if (at < 0 || to < 0 || to >= layout.length) return layout;
  const out = [...layout];
  [out[at], out[to]] = [out[to]!, out[at]!];
  return out;
}
