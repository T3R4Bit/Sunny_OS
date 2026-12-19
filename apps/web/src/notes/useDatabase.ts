/** A database's columns and rows, read again when something they show has changed. */
import { type Schemas, unwrap } from "@sunny-os/api";
import { useEffect, useRef } from "react";
import { api, useApp } from "../lib/core";
import { type Resource, useResource } from "../lib/hooks";
import { nameOf } from "./model";

export type Data = Schemas["DatabaseData"];

const last = (path: string) => nameOf(path).toLowerCase();

/** The pages rollups read, which may be anywhere, by the last part of their name. */
export function rolledUp({ info, rows }: Pick<Data, "info" | "rows">): Set<string> {
  const columns = (info.columns ?? []).filter((c) => c.kind === "rollup").map((c) => c.relation);
  const named = rows.flatMap((row) => columns.flatMap((c) => row.props[c ?? ""] ?? []));
  return new Set(named.filter(Boolean).map(last));
}

/** ``null`` reads nothing. A page that shows one row asks for news of its columns only. */
export function useDatabase(path: string | null, scope: "rows" | "columns" = "rows") {
  /** Changes being sent from here, and how many there have been. */
  const own = useRef({ count: 0, sent: Promise.resolve() as Promise<unknown> });
  const data: Resource<Data | null> = useResource<Data | null>(async () => {
    if (path === null) return null;
    for (;;) {
      await own.current.sent;
      const { count } = own.current;
      const read = await unwrap(api.GET("/api/pages/database", { params: { query: { path } } }));
      // A reading from before a change made here would put the old value back for a moment, and
      // the next change would start from that.
      if (count === own.current.count) return read;
    }
  }, `database:${path}`);
  const news = useApp((s) => s.pages);
  const { reload, data: held } = data;
  const seen = useRef(news.revision);
  const shown = useRef(held);
  shown.current = held;
  useEffect(() => {
    if (seen.current === news.revision) return;
    seen.current = news.revision;
    if (path === null) return;
    const changed = news.news;
    // Without the list of what changed, as after being offline, everything may have.
    if (changed) {
      const rolled = shown.current ? rolledUp(shown.current) : new Set<string>();
      const touched = [
        ...(changed.paths ?? []),
        ...(changed.gone ?? []),
        ...Object.keys(changed.moved ?? {}),
      ];
      const mine = (p: string) =>
        p === path || (scope === "rows" && p.startsWith(`${path}/`)) || rolled.has(last(p));
      if (!touched.some(mine)) return;
    }
    const timer = setTimeout(reload, 150);
    return () => clearTimeout(timer);
  }, [news, path, scope, reload]);
  return {
    ...data,
    /** Sends a change that is shown already. Readings wait until it has arrived. */
    send: <T>(change: Promise<T>): Promise<T> => {
      const { count, sent } = own.current;
      own.current = { count: count + 1, sent: Promise.allSettled([sent, change]) };
      return change;
    },
  };
}
