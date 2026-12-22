/** Unsent text kept on this device, and copies of pages read here, for when core is out of reach. */
import { ApiError, type Schemas } from "@sunny-os/api";
import { cache, DRAFT } from "../lib/cache";
import { api, unwrap } from "../lib/core";
import type { Layout } from "./categories";
import type { PageRow } from "./model";
import type { Draft } from "./session";

type Detail = Schemas["PageDetail"];

export const drafts = {
  get: (path: string) => cache.get<Draft>(DRAFT + path),
  keep: (path: string, draft: Draft) => void cache.put(DRAFT + path, draft),
  drop: (path: string) => cache.remove(DRAFT + path),
  paths: async () => (await cache.keys(DRAFT)).map((key) => key.slice(DRAFT.length)),
};

export const savePage = (path: string, text: string, base: string) =>
  unwrap(api.PUT("/api/pages/item", { body: { path, text, base } }));

/** Pages open in this window look after their own drafts. */
const open = new Set<string>();
export function holdPage(path: string): () => void {
  open.add(path);
  return () => open.delete(path);
}

let sending = false;

/** Sends text typed while core was out of reach, except for the page being opened. Returns the
 * pages core would not take. */
export async function sendDrafts(current: string): Promise<string[]> {
  if (sending) return [];
  sending = true;
  const stuck: string[] = [];
  try {
    for (const path of await drafts.paths()) {
      if (open.has(path) || path === current) continue;
      const draft = await drafts.get(path);
      if (!draft) continue;
      try {
        await savePage(path, draft.text, draft.base);
        await drafts.drop(path);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status === 401 || error.status >= 500) break;
        stuck.push(path);
      }
    }
  } finally {
    sending = false;
  }
  return stuck;
}

const reachable = (error: unknown) => error instanceof ApiError && error.status < 500;

/** A page from core, or the copy read here last when core cannot be reached. */
export async function readPage(path: string): Promise<{ page: Detail; offline: boolean }> {
  try {
    const page = await unwrap(api.GET("/api/pages/item", { params: { query: { path } } }));
    void cache.put(`page:${page.path}`, page);
    return { page, offline: false };
  } catch (error) {
    const copy = reachable(error) ? undefined : await cache.get<Detail>(`page:${path}`);
    if (!copy) throw error;
    return { page: copy, offline: true };
  }
}

export interface PageListing {
  pages: PageRow[];
  /** The sidebar's categories, in order. */
  categories: string[];
}

export async function readWorkspace(): Promise<PageListing> {
  try {
    const { pages, categories = [] } = await unwrap(api.GET("/api/pages"));
    void cache.put("pages", pages);
    void cache.put("categories", categories);
    return { pages, categories };
  } catch (error) {
    const copy = reachable(error) ? undefined : await cache.get<PageRow[]>("pages");
    if (!copy) throw error;
    return { pages: copy, categories: (await cache.get<string[]>("categories")) ?? [] };
  }
}

export async function readPages(): Promise<PageRow[]> {
  return (await readWorkspace()).pages;
}

/** Replaces the sidebar's categories, and gives back the pages as they are then. */
export async function saveCategories(layout: Layout): Promise<PageListing> {
  const { pages, categories = [] } = await unwrap(
    api.PUT("/api/pages/categories", { body: { categories: layout } }),
  );
  return { pages, categories };
}
