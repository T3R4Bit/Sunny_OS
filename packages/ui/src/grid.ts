/** Widget layout: an ordered list packed first-fit into 12, 6 or 2 columns. */

export type WidgetSize = "S" | "M" | "L";

export const SPANS: Record<WidgetSize, { w: number; h: number }> = {
  S: { w: 1, h: 1 },
  M: { w: 2, h: 1 },
  L: { w: 2, h: 2 },
};

export interface GridItem {
  id: string;
  size: WidgetSize;
  hidden?: boolean;
}

export interface Placed extends GridItem {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function columnsFor(width: number): 12 | 6 | 2 {
  if (width >= 1100) return 12;
  if (width >= 600) return 6;
  return 2;
}

export function pack(items: GridItem[], columns: number): Placed[] {
  const taken = new Set<string>();
  const free = (x: number, y: number, w: number, h: number) => {
    for (let i = x; i < x + w; i++) {
      for (let j = y; j < y + h; j++) if (taken.has(`${i},${j}`)) return false;
    }
    return true;
  };
  return items
    .filter((item) => !item.hidden)
    .map((item) => {
      const span = SPANS[item.size];
      const w = Math.min(span.w, columns);
      const h = span.h;
      for (let y = 0; ; y++) {
        for (let x = 0; x + w <= columns; x++) {
          if (!free(x, y, w, h)) continue;
          for (let i = x; i < x + w; i++) {
            for (let j = y; j < y + h; j++) taken.add(`${i},${j}`);
          }
          return { ...item, x, y, w, h };
        }
      }
    });
}

export const rowsOf = (placed: Placed[]) => placed.reduce((n, p) => Math.max(n, p.y + p.h), 0);

/** Put `id` where `targetId` sits; the others shift along. */
export function moveBefore<T extends GridItem>(items: T[], id: string, targetId: string): T[] {
  const from = items.findIndex((i) => i.id === id);
  const to = items.findIndex((i) => i.id === targetId);
  if (from < 0 || to < 0 || from === to) return items;
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return next;
}

export function nudge<T extends GridItem>(items: T[], id: string, by: -1 | 1): T[] {
  const visible = items.filter((i) => !i.hidden);
  const at = visible.findIndex((i) => i.id === id);
  const other = visible[at + by];
  return at < 0 || !other ? items : moveBefore(items, id, other.id);
}

/**
 * The saved layout decides order, size and visibility. Widgets it does not know are appended,
 * widgets that no longer exist are dropped, and unsupported sizes fall back to the default.
 */
export function reconcile(
  saved: GridItem[],
  defaults: GridItem[],
  sizes: (id: string) => readonly WidgetSize[],
): GridItem[] {
  const known = new Map(defaults.map((d) => [d.id, d]));
  const seen = new Set<string>();
  const out: GridItem[] = [];
  for (const item of saved) {
    const base = known.get(item.id);
    if (!base || seen.has(item.id)) continue;
    seen.add(item.id);
    const size = sizes(item.id).includes(item.size) ? item.size : base.size;
    out.push({ id: item.id, size, hidden: item.hidden ?? false });
  }
  return [...out, ...defaults.filter((d) => !seen.has(d.id))];
}
