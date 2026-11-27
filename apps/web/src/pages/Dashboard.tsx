import { type Layout, unwrap } from "@parhelion/api";
import { Button, columnsFor, type GridItem, reconcile, WidgetGrid } from "@parhelion/ui";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cache } from "../lib/cache";
import { api, report, useApp } from "../lib/core";
import { useNow, useSize } from "../lib/hooks";
import { navigate, useLocation } from "../lib/router";
import { registry, type Widget } from "../widgets";
import { DESKTOP_LAYOUT, KIOSK_LAYOUT } from "../widgets/layout";

const DeepStats = lazy(() => import("./DeepStats"));
const HEADER = 52;

const definitionsFor = (scopes: string[], kiosk: boolean): Map<string, Widget> =>
  new Map(
    registry
      .filter((w) => !w.scope || (!kiosk && scopes.includes(w.scope)))
      .filter((w) => !kiosk || w.lite)
      .map((w) => [w.id, w]),
  );

export default function Dashboard({ kiosk = false }: { kiosk?: boolean }) {
  const widgets = useApp((s) => s.widgets);
  const scopes = useApp((s) => s.session?.scopes);
  const { query } = useLocation();
  const editing = !kiosk && query.get("edit") === "1";
  const now = useNow(15_000);
  const [ref, size] = useSize<HTMLDivElement>();
  const [viewport, setViewport] = useState({ width: innerWidth, height: innerHeight });
  const definitions = useMemo(() => definitionsFor(scopes ?? [], kiosk), [scopes, kiosk]);
  const defaults = useMemo(
    () => (kiosk ? KIOSK_LAYOUT : DESKTOP_LAYOUT).filter((i) => definitions.has(i.id)),
    [definitions, kiosk],
  );
  const [saved, setSaved] = useState<GridItem[] | null>(null);
  const touched = useRef(false);

  useEffect(() => {
    const resize = () => setViewport({ width: innerWidth, height: innerHeight });
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  // Cached layout first, then the copy core holds for this device.
  useEffect(() => {
    if (kiosk) return;
    let live = true;
    void cache.get<GridItem[]>("layout").then((cached) => {
      if (live && cached && !touched.current) setSaved(cached);
    });
    unwrap(api.GET("/api/layout"))
      .then((layout) => {
        if (!live || touched.current || !layout.items.length) return;
        const items = [...layout.items].sort((a, b) => a.y - b.y || a.x - b.x);
        setSaved(items);
        void cache.put("layout", items);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [kiosk]);

  const items = reconcile(saved ?? defaults, defaults, (id) => definitions.get(id)?.sizes ?? []);

  const save = useRef<ReturnType<typeof setTimeout>>(undefined);
  const change = useCallback((next: GridItem[]) => {
    touched.current = true;
    setSaved(next);
    void cache.put("layout", next);
    clearTimeout(save.current);
    save.current = setTimeout(() => {
      // The order is the layout; x carries the position so core keeps it.
      const body: Layout = {
        items: next.map((item, index) => ({
          id: item.id,
          size: item.size,
          hidden: item.hidden ?? false,
          x: index,
          y: 0,
        })),
      };
      unwrap(api.PUT("/api/layout", { body })).catch(report);
    }, 500);
  }, []);

  const toggleEdit = useCallback(() => navigate(editing ? "/" : "/?edit=1", true), [editing]);

  useEffect(() => {
    if (kiosk) return;
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.key.toLowerCase() !== "e" || event.ctrlKey || event.metaKey || event.altKey) return;
      if (target.closest?.("input, textarea, select, dialog, [contenteditable]")) return;
      toggleEdit();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [kiosk, toggleEdit]);

  const hidden = items.filter((i) => i.hidden);
  // By device width, so a laptop with a sidebar still gets the desktop grid.
  const columns = columnsFor(viewport.width);
  const chrome = kiosk ? 64 : HEADER;

  return (
    <div className="dashboard">
      {!kiosk && (
        <header className="page-head">
          <h1>Dashboard</h1>
          <div className="row wrap">
            {editing &&
              hidden.map((item) => (
                <Button
                  key={item.id}
                  onClick={() =>
                    change(items.map((i) => (i.id === item.id ? { ...i, hidden: false } : i)))
                  }
                >
                  Show {definitions.get(item.id)?.title}
                </Button>
              ))}
            {editing && <Button onClick={() => change(defaults)}>Reset layout</Button>}
            <Button active={editing} onClick={toggleEdit}>
              {editing ? "Done" : "Edit layout"} <kbd>E</kbd>
            </Button>
          </div>
        </header>
      )}
      <div ref={ref} className="grid-host">
        {size.width > 0 && (
          <WidgetGrid
            items={items}
            columns={columns}
            height={viewport.height - chrome - 24}
            editing={editing}
            definitions={definitions}
            sources={widgets}
            now={now}
            onChange={change}
          />
        )}
      </div>
      {!kiosk && <WhenNear>{<DeepStats />}</WhenNear>}
    </div>
  );
}

/** Loads the chart code only once it is scrolled toward. */
function WhenNear({ children }: { children: React.ReactNode }) {
  const [near, setNear] = useState(false);
  const observer = useRef<IntersectionObserver | null>(null);
  const ref = useCallback((node: HTMLDivElement | null) => {
    observer.current?.disconnect();
    if (!node) return;
    observer.current = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setNear(true);
          observer.current?.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.current.observe(node);
  }, []);
  return (
    <div ref={ref} className="deep">
      <h2 className="section-title">Deep stats</h2>
      {near && <Suspense fallback={<div className="panel tall" />}>{children}</Suspense>}
    </div>
  );
}
