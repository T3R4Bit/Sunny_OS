/**
 * Lays out the network diagram: the internet at the top, each device under what it connects to,
 * and the devices with no connection listed in a band of their own at the bottom.
 *
 * Pure: sizes come from fixed line heights and an estimate of text widths, never from the page.
 */
import type { Schemas } from "@sunny-os/api";

type Machine = Schemas["Machine"];
type Host = Schemas["NetworkHost"];
type LocalNetwork = Schemas["LocalNetwork"];
type Uplink = Schemas["MachineUplink"];
export type Kind = Machine["kind"];
export type Health = "good" | "bad" | "unknown";

export const KINDS: Record<Kind, string> = {
  router: "Router",
  switch: "Switch",
  access_point: "Access point",
  server: "Server",
  computer: "Computer",
  phone: "Phone",
  tablet: "Tablet",
  tv: "TV",
  display: "Display",
  other: "Other",
};
export const PARTS: Record<Schemas["MachinePart"]["kind"], string> = {
  cpu: "CPU",
  memory: "Memory",
  gpu: "GPU",
  network: "Network",
  storage: "Storage",
  other: "Other",
};
export const ITEMS: Record<Schemas["MachineItem"]["kind"], string> = {
  app: "App",
  vm: "VM",
  container: "Container",
  pool: "Pool",
  share: "Share",
};
/** The short tag drawn before an item's name. */
export const ITEM_TAGS: Record<Schemas["MachineItem"]["kind"], string> = {
  app: "APP",
  vm: "VM",
  container: "CT",
  pool: "POOL",
  share: "SHARE",
};
export const MEDIUMS: Record<Uplink["medium"], string> = {
  cable: "Cable",
  wifi: "Wi-Fi",
  vpn: "VPN",
};
export const SPEEDS: Uplink["speed"][] = ["", "100M", "1G", "2.5G", "5G", "10G", "25G"];

/** Infrastructure first, then what hangs off it. */
const ORDER: Kind[] = [
  "router",
  "switch",
  "access_point",
  "server",
  "computer",
  "display",
  "tv",
  "tablet",
  "phone",
  "other",
];

export const TAB = 24;
export const PAD = 12;
export const LINE = 18;
/** The space a section's heading takes, with the gap above it. */
export const HEAD = 26;
export const NARROW = 256;
export const WIDE = 456;
const GAP_X = 24;
const GAP_Y = 64;
const MARGIN = 16;
const CLOUD = { w: 168, h: 72 };
const SIDE_W = 280;
/** More items than this get two columns and a wide card. */
const ONE_COLUMN = 5;

/** Rough width of text in px, a little generous so estimates truncate rather than overflow. */
export function textWidth(text: string, size: number, mono = false): number {
  return text.length * size * (mono ? 0.62 : 0.56);
}

/** Text cut to fit ``width`` px, with an ellipsis when cut. */
export function clip(text: string, width: number, size: number, mono = false): string {
  if (textWidth(text, size, mono) <= width) return text;
  const chars = Math.max(1, Math.floor(width / (size * (mono ? 0.62 : 0.56))) - 1);
  return `${text.slice(0, chars)}…`;
}

const TAILNET = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\.ts\.net$|^fd7a:115c:a1e0:/i;
export const onTailnet = (address: string) => TAILNET.test(address);

export interface Service {
  name: string;
  port: number | null;
  tone: "ok" | "danger" | "warning" | "off";
}

/** What one card shows. A host core calls that is not in the owner's list has no machine. */
export interface Card {
  id: string;
  title: string;
  kind: string;
  machine: Machine | null;
  /** First body line, then the address line, then the rest. */
  model: string;
  address: string;
  network: string;
  lines: string[];
  parts: Schemas["MachinePart"][];
  items: Schemas["MachineItem"][];
  services: Service[];
  online: boolean | null;
  tailnet: boolean;
  core: boolean;
  columns: 1 | 2;
  w: number;
  h: number;
}

export interface Placed extends Card {
  x: number;
  /** Top of the card's body. Its tab sits above, from ``y - TAB``. */
  y: number;
  tabW: number;
}

export interface Wire {
  id: string;
  points: [number, number][];
  medium: Uplink["medium"];
  speed: Uplink["speed"];
  health: Health;
  label: string;
  at: [number, number];
}

export interface Band {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Diagram {
  width: number;
  height: number;
  cloud: { x: number; y: number; w: number; h: number } | null;
  /** Hosts core calls on the internet, listed beside the cloud. */
  internet: { x: number; y: number; w: number; hosts: Host[] } | null;
  cards: Placed[];
  wires: Wire[];
  band: Band | null;
}

const STATES: Record<Schemas["NetworkService"]["status"], Service["tone"]> = {
  connected: "ok",
  failing: "danger",
  unchecked: "warning",
  not_configured: "off",
};

function services(host: Host | undefined): Service[] {
  return (host?.services ?? []).map((s) => ({
    name: s.name,
    port: s.port ?? null,
    tone: STATES[s.status],
  }));
}

function measure(card: Omit<Card, "h">): number {
  let h = PAD + LINE * (2 + card.lines.length);
  if (card.parts.length) h += HEAD + LINE * card.parts.length;
  if (card.items.length) h += HEAD + LINE * Math.ceil(card.items.length / card.columns);
  if (card.services.length) h += HEAD + LINE * card.services.length;
  return h + PAD;
}

export function machineCard(
  machine: Machine,
  host: Host | undefined,
  networks: LocalNetwork[],
): Card {
  const items = machine.items ?? [];
  const columns = items.length > ONE_COLUMN ? 2 : 1;
  const card: Omit<Card, "h"> = {
    id: machine.id,
    title: machine.name,
    // "Router · Router" says nothing twice.
    kind:
      KINDS[machine.kind].toLowerCase() === machine.name.toLowerCase() ? "" : KINDS[machine.kind],
    machine,
    model: machine.model ?? "",
    address: machine.addresses.slice(0, 2).join(" · "),
    network: networks.find((n) => n.id === machine.network)?.name ?? "",
    lines: [machine.os ?? "", machine.note].filter(Boolean),
    parts: machine.hardware ?? [],
    items,
    services: services(host),
    online: host?.online ?? null,
    tailnet: machine.addresses.some(onTailnet),
    core: !!machine.core,
    columns,
    w: columns === 2 ? WIDE : NARROW,
  };
  return { ...card, h: measure(card) };
}

/** A host core calls that the owner has not listed. */
export function hostCard(host: Host): Card {
  const core = host.scope === "core";
  const card: Omit<Card, "h"> = {
    id: `host:${host.address || "core"}`,
    title: core ? "Sunny OS core" : host.name,
    kind: "not listed",
    machine: null,
    model: "",
    address: host.address,
    network: "",
    lines: [],
    parts: [],
    items: [],
    services: services(host),
    online: host.online ?? null,
    tailnet: onTailnet(host.address),
    core,
    columns: 1,
    w: NARROW,
  };
  return { ...card, h: measure(card) };
}

const health = (card: Card): Health =>
  card.online === false ? "bad" : card.online ? "good" : "unknown";

interface Node {
  card: Card;
  uplink: Uplink | null;
  children: Node[];
  span: number;
  /** Set on a stand-in that holds devices with nothing under them, in rows. */
  block?: Node[][];
}

/** Devices with nothing under them wrap into rows of this many, so the diagram stays narrow. */
const PER_ROW = 3;

/** Wraps a device's childless children into a block of rows, beside any that have their own. */
function wrap(node: Node): void {
  for (const child of node.children) wrap(child);
  const leaves = node.children.filter((c) => !c.children.length);
  if (leaves.length <= PER_ROW) return;
  const rows: Node[][] = [];
  for (let i = 0; i < leaves.length; i += PER_ROW) rows.push(leaves.slice(i, i + PER_ROW));
  const rowWidth = (row: Node[]) =>
    row.reduce((sum, n) => sum + n.card.w, 0) + (row.length - 1) * GAP_X;
  const rowHeight = (row: Node[]) => Math.max(...row.map((n) => n.card.h));
  const h = rows.reduce((sum, row) => sum + rowHeight(row), 0) + (rows.length - 1) * (GAP_Y + TAB);
  const stand: Node = {
    card: {
      ...leaves[0]!.card,
      id: `block:${node.card.id}`,
      w: Math.max(...rows.map(rowWidth)),
      h,
    },
    uplink: null,
    children: [],
    span: 0,
    block: rows,
  };
  node.children = [...node.children.filter((c) => c.children.length), stand];
}

/** Infrastructure first, then the device Sunny OS runs on, then by name. */
function sorted(nodes: Node[]): Node[] {
  const rank = (n: Node) => ORDER.indexOf(n.card.machine?.kind ?? "other");
  return nodes.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      Number(b.card.core) - Number(a.card.core) ||
      a.card.title.localeCompare(b.card.title),
  );
}

function spanOf(node: Node): number {
  const children = node.children.reduce((sum, c) => sum + spanOf(c), 0);
  const gaps = Math.max(0, node.children.length - 1) * GAP_X;
  node.span = Math.max(node.card.w, children + gaps);
  return node.span;
}

function depthHeights(nodes: Node[], depth: number, heights: number[]): void {
  for (const node of nodes) {
    heights[depth] = Math.max(heights[depth] ?? 0, node.card.h);
    depthHeights(node.children, depth + 1, heights);
  }
}

export const tabText = (card: Card) => (card.kind ? `${card.title} · ${card.kind}` : card.title);
const tabWidth = (card: Card) => Math.min(card.w - 96, textWidth(tabText(card), 12) + 2 * PAD);

/**
 * Places a row of trees from ``top`` (the tab top of their first row). Wires run from each parent
 * to its children; ``from`` gives where the roots' wire starts, if anywhere.
 */
function placeForest(
  roots: Node[],
  left: number,
  top: number,
  from: [number, number] | null,
  out: { cards: Placed[]; wires: Wire[] },
): { width: number; bottom: number } {
  const heights: number[] = [];
  depthHeights(roots, 0, heights);
  const rows: number[] = [];
  heights.forEach((_, depth) => {
    rows[depth] = depth === 0 ? top + TAB : rows[depth - 1]! + heights[depth - 1]! + GAP_Y + TAB;
  });

  const wire = (
    start: [number, number],
    busY: number,
    child: Placed,
    uplink: Uplink | null,
    trunk?: { x: number; y: number },
  ) => {
    const end: [number, number] = [child.x + child.tabW / 2, child.y - TAB];
    const medium = uplink?.medium ?? "cable";
    // A later row of a block is reached down a trunk beside the block.
    const via: [number, number][] = trunk
      ? [
          [trunk.x, busY],
          [trunk.x, trunk.y],
          [end[0], trunk.y],
        ]
      : [[end[0], busY]];
    out.wires.push({
      id: `${start.join(",")}>${child.id}`,
      points: [start, [start[0], busY], ...via, end],
      medium,
      speed: uplink?.speed ?? "",
      health: health(child),
      label: medium === "cable" ? (uplink?.speed ?? "") : MEDIUMS[medium],
      at: [end[0] + 6, end[1] - 6],
    });
  };

  const placeBlock = (block: Node[][], x0: number, depth: number, parent: Placed) => {
    const start: [number, number] = [parent.x + parent.w / 2, parent.y + parent.h];
    const busY = rows[depth - 1]! + heights[depth - 1]! + GAP_Y / 2;
    let y = rows[depth]!;
    block.forEach((row, r) => {
      let x = x0;
      for (const leaf of row) {
        const placed: Placed = { ...leaf.card, x, y, tabW: tabWidth(leaf.card) };
        out.cards.push(placed);
        const trunk = r ? { x: x0 - GAP_X / 2, y: y - TAB - GAP_Y / 2 } : undefined;
        wire(start, busY, placed, leaf.uplink, trunk);
        x += leaf.card.w + GAP_X;
      }
      y += Math.max(...row.map((n) => n.card.h)) + GAP_Y + TAB;
    });
  };

  const place = (node: Node, x0: number, depth: number, parent: Placed | null) => {
    if (node.block) {
      if (parent) placeBlock(node.block, x0 + (node.span - node.card.w) / 2, depth, parent);
      return;
    }
    const y = rows[depth]!;
    const placed: Placed = {
      ...node.card,
      x: x0 + (node.span - node.card.w) / 2,
      y,
      tabW: tabWidth(node.card),
    };
    out.cards.push(placed);
    if (parent) {
      const start: [number, number] = [parent.x + parent.w / 2, parent.y + parent.h];
      wire(start, rows[depth - 1]! + heights[depth - 1]! + GAP_Y / 2, placed, node.uplink);
    } else if (from) {
      wire(from, (from[1] + y - TAB) / 2, placed, node.uplink);
    }
    const inner = node.children.reduce((sum, c) => sum + c.span, 0);
    let x = x0 + (node.span - inner - Math.max(0, node.children.length - 1) * GAP_X) / 2;
    for (const child of node.children) {
      place(child, x, depth + 1, placed);
      x += child.span + GAP_X;
    }
  };

  let x = left;
  for (const root of roots) {
    place(root, x, 0, null);
    x += root.span + GAP_X;
  }
  const last = heights.length - 1;
  return {
    width: Math.max(0, x - left - GAP_X),
    bottom: last < 0 ? top : rows[last]! + heights[last]!,
  };
}

export function layout(machines: Machine[], hosts: Host[], networks: LocalNetwork[]): Diagram {
  const byMachine = new Map(hosts.filter((h) => h.machine_id).map((h) => [h.machine_id!, h]));
  const ids = new Set(machines.map((m) => m.id));
  const nodes = new Map<string, Node>(
    machines.map((m) => [
      m.id,
      { card: machineCard(m, byMachine.get(m.id), networks), uplink: null, children: [], span: 0 },
    ]),
  );
  const fromInternet: Node[] = [];
  const loose: Node[] = [];
  for (const machine of machines) {
    const node = nodes.get(machine.id)!;
    const to = machine.uplink?.to;
    if (to === "internet") {
      node.uplink = machine.uplink!;
      fromInternet.push(node);
    } else if (to && ids.has(to)) {
      node.uplink = machine.uplink!;
      nodes.get(to)!.children.push(node);
    } else {
      loose.push(node);
    }
  }
  for (const host of hosts) {
    if (host.machine_id || host.scope === "internet") continue;
    if (host.scope === "core" && host.services.length === 0) continue;
    loose.push({ card: hostCard(host), uplink: null, children: [], span: 0 });
  }
  for (const node of nodes.values()) sorted(node.children);
  sorted(fromInternet);
  sorted(loose);
  for (const root of [...fromInternet, ...loose]) wrap(root);
  for (const root of [...fromInternet, ...loose]) spanOf(root);

  const out = { cards: [] as Placed[], wires: [] as Wire[] };
  const outside = hosts.filter((h) => h.scope === "internet");
  const sideH = outside.length ? HEAD + LINE * outside.length + PAD : 0;
  let width = 0;
  let bottom = MARGIN;
  let cloud: Diagram["cloud"] = null;
  let internet: Diagram["internet"] = null;

  if (fromInternet.length || outside.length) {
    const span =
      fromInternet.reduce((sum, r) => sum + r.span, 0) +
      Math.max(0, fromInternet.length - 1) * GAP_X;
    const treeWidth = Math.max(span, CLOUD.w);
    cloud = { x: MARGIN + (treeWidth - CLOUD.w) / 2, y: MARGIN, ...CLOUD };
    if (outside.length) {
      internet = { x: cloud.x + CLOUD.w + 2 * GAP_X, y: MARGIN, w: SIDE_W, hosts: outside };
    }
    const top = MARGIN + Math.max(CLOUD.h, sideH) + GAP_Y;
    const start: [number, number] = [cloud.x + CLOUD.w / 2, cloud.y + CLOUD.h];
    const placed = placeForest(fromInternet, MARGIN + (treeWidth - span) / 2, top, start, out);
    width = Math.max(MARGIN + treeWidth, internet ? internet.x + internet.w : 0);
    bottom = fromInternet.length ? placed.bottom : MARGIN + Math.max(CLOUD.h, sideH);
  }

  let band: Band | null = null;
  if (loose.length) {
    const limit = Math.max(width - MARGIN, 3 * NARROW + 2 * GAP_X);
    const top = bottom + (cloud ? GAP_Y : 0);
    let rowTop = top + HEAD;
    let row: Node[] = [];
    let used = 0;
    let widest = 0;
    const flush = () => {
      if (!row.length) return;
      const placed = placeForest(row, MARGIN, rowTop, null, out);
      widest = Math.max(widest, placed.width);
      rowTop = placed.bottom + GAP_Y / 2;
      row = [];
      used = 0;
    };
    for (const node of loose) {
      if (row.length && used + GAP_X + node.span > limit) flush();
      used += (row.length ? GAP_X : 0) + node.span;
      row.push(node);
    }
    flush();
    const end = rowTop - GAP_Y / 2;
    band = {
      label: "No connection listed",
      x: MARGIN / 2,
      y: top,
      w: widest + MARGIN,
      h: end - top + MARGIN / 2,
    };
    width = Math.max(width, MARGIN + widest);
    bottom = end + MARGIN / 2;
  }

  return {
    width: width + MARGIN,
    height: bottom + MARGIN,
    cloud,
    internet,
    cards: out.cards,
    wires: out.wires,
    band,
  };
}

/** ``Switch by cable, 2.5G``; empty when nothing is listed. */
export function connection(machine: Machine, machines: Machine[]): string {
  const uplink = machine.uplink;
  if (!uplink) return "";
  const target =
    uplink.to === "internet" ? "the internet" : machines.find((m) => m.id === uplink.to)?.name;
  if (!target) return "";
  const how = { cable: "by cable", wifi: "over Wi-Fi", vpn: "over a VPN" }[uplink.medium];
  const speed = uplink.medium === "cable" && uplink.speed ? `, ${uplink.speed}` : "";
  return `${target} ${how}${speed}`;
}

/** The device itself and every device that connects through it, which it cannot connect to. */
export function through(id: string, machines: Machine[]): Set<string> {
  const found = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const m of machines) {
      if (m.uplink && found.has(m.uplink.to) && !found.has(m.id)) {
        found.add(m.id);
        grew = true;
      }
    }
  }
  return found;
}
