/**
 * Observer state and geometry. Pure: events go in, a list of shapes comes out, and a renderer only
 * draws them, so both renderers show the same picture.
 */
import type { AgentEvent, ObserverNode } from "@sunny-os/api";
import { color } from "@sunny-os/ui/tokens";

export type Shape =
  | {
      kind: "arc";
      x: number;
      y: number;
      r: number;
      from: number;
      to: number;
      width: number;
      color: string;
      alpha: number;
    }
  | { kind: "dot"; x: number; y: number; r: number; color: string; alpha: number }
  | {
      kind: "line";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      width: number;
      color: string;
      alpha: number;
    }
  | {
      kind: "poly";
      points: number[];
      color: string;
      alpha: number;
      fill: boolean;
      width: number;
    };

export interface PlacedNode extends ObserverNode {
  x: number;
  y: number;
  angle: number;
  active: boolean;
  waiting: boolean;
}

export interface Scene {
  shapes: Shape[];
  nodes: PlacedNode[];
  core: { x: number; y: number; r: number };
}

interface Pulse {
  node: string;
  start: number;
  travel: number;
  /** 0..1, from the call's duration. */
  weight: number;
}

interface Burst {
  node: string;
  start: number;
  kind: "write" | "error";
}

interface Job {
  node: string;
  created: number;
  runAt: number;
}

export const LIMITS = { full: { pulses: 40, particles: 90 }, lite: { pulses: 14, particles: 18 } };
const BURST_MS = 900;
const FLARE_MS = 1800;
const TAU = Math.PI * 2;

/** Longer calls make longer, brighter pulses (log scale, 100 ms to 60 s). */
export function pulseWeight(durationMs: number | null | undefined): number {
  const ms = Math.max(100, Math.min(60_000, durationMs ?? 600));
  return Math.log(ms / 100) / Math.log(600);
}

export class ObserverModel {
  nodes = new Map<string, ObserverNode>();
  sessions = new Map<string, string>(); // session -> node
  running = new Map<string, { node: string; start: number }>(); // tool call -> node
  approvals = new Map<string, string>(); // approval -> node
  jobs = new Map<string, Job>();
  pulses: Pulse[] = [];
  bursts: Burst[] = [];
  ticker: AgentEvent[] = [];
  sleeping = false;
  private seen = new Set<string>();

  constructor(readonly lite = false) {}

  setNodes(nodes: ObserverNode[]): void {
    for (const node of nodes) this.nodes.set(node.id, node);
  }

  private nodeFor(event: AgentEvent): string {
    if (!this.nodes.has(event.node)) {
      this.nodes.set(event.node, {
        id: event.node,
        label: event.project,
        kind: "project",
        profile: event.profile ?? "default",
      });
    }
    return event.node;
  }

  /** `live` is false for history: it fills the ticker and state without animating. */
  apply(event: AgentEvent, now: number, live = true): void {
    const key = `${event.id}:${event.ts}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    if (this.seen.size > 600) this.seen.delete(this.seen.values().next().value!);
    const node = this.nodeFor(event);
    const animate = live && !this.sleeping;
    const call = event.ref ?? `${event.session_id}:${event.tool}`;
    if (event.type !== "job_scheduled") this.ticker = [...this.ticker.slice(-5), event];

    switch (event.type) {
      case "session_start":
        if (event.session_id) this.sessions.set(event.session_id, node);
        break;
      case "session_end":
        if (event.session_id) this.sessions.delete(event.session_id);
        break;
      case "tool_start":
        if (event.session_id) this.sessions.set(event.session_id, node);
        this.running.set(call, { node, start: now });
        break;
      case "tool_end":
        this.running.delete(call);
        if (animate) {
          const weight = pulseWeight(event.duration_ms);
          this.pulses.push({ node, start: now, travel: 700 + weight * 700, weight });
          const limit = (this.lite ? LIMITS.lite : LIMITS.full).pulses;
          if (this.pulses.length > limit) this.pulses.splice(0, this.pulses.length - limit);
        }
        break;
      case "file_write":
      case "commit":
        if (animate) this.bursts.push({ node, start: now, kind: "write" });
        break;
      case "error":
        if (animate) this.bursts.push({ node, start: now, kind: "error" });
        break;
      case "approval":
        this.approvals.set(event.ref ?? event.id, node);
        break;
      case "approval_resolved":
        if (event.ref) this.approvals.delete(event.ref);
        break;
      case "job_scheduled":
        if (event.run_at) {
          this.jobs.set(event.ref ?? event.action ?? event.id, {
            node,
            created: now,
            runAt: Date.parse(event.run_at),
          });
        }
        break;
      case "job_run":
        for (const [id, job] of this.jobs) if (job.node === node) this.jobs.delete(id);
        if (animate) this.bursts.push({ node, start: now, kind: "write" });
        break;
    }
  }

  prune(now: number): void {
    this.pulses = this.pulses.filter((p) => now - p.start < p.travel);
    this.bursts = this.bursts.filter(
      (b) => now - b.start < (b.kind === "error" ? FLARE_MS : BURST_MS),
    );
    for (const [id, call] of this.running) {
      if (now - call.start > 600_000) this.running.delete(id);
    }
    for (const [id, job] of this.jobs) if (now - job.runAt > 60_000) this.jobs.delete(id);
  }

  place(width: number, height: number): PlacedNode[] {
    const cx = width / 2;
    const cy = height / 2;
    const rx = Math.max(80, width * 0.38);
    const ry = Math.max(70, height * 0.34);
    const list = [...this.nodes.values()].sort(
      (a, b) => a.profile.localeCompare(b.profile) || a.id.localeCompare(b.id),
    );
    const activeNodes = new Set(this.sessions.values());
    const waiting = new Set(this.approvals.values());
    return list.map((node, i) => {
      const angle = -Math.PI / 2 + ((i + 0.5) / list.length) * TAU;
      return {
        ...node,
        angle,
        x: cx + Math.cos(angle) * rx,
        y: cy + Math.sin(angle) * ry,
        active: activeNodes.has(node.id),
        waiting: waiting.has(node.id),
      };
    });
  }

  scene(now: number, width: number, height: number): Scene {
    this.prune(now);
    const cx = width / 2;
    const cy = height / 2;
    const unit = Math.min(width, height);
    const r = unit * 0.11;
    // Asleep, everything slows to a breathing idle.
    const t = (this.sleeping ? now * 0.15 : now) / 1000;
    const breath = this.sleeping ? 0.55 + 0.25 * Math.sin(t * 6) : 1;
    const shapes: Shape[] = [];
    const nodes = this.place(width, height);
    const at = new Map(nodes.map((n) => [n.id, n]));
    const arc = (radius: number, from: number, span: number, w: number, c: string, a: number) =>
      shapes.push({
        kind: "arc",
        x: cx,
        y: cy,
        r: radius,
        from,
        to: from + span,
        width: w,
        color: c,
        alpha: a * breath,
      });

    // Dust: fixed orbits, so it costs no state.
    const particles = (this.lite ? LIMITS.lite : LIMITS.full).particles;
    for (let i = 0; i < particles; i++) {
      const orbit = r * (1.7 + ((i * 37) % 100) / 38);
      const angle = i * 2.399 + t * (0.02 + (i % 5) * 0.006);
      shapes.push({
        kind: "dot",
        x: cx + Math.cos(angle) * orbit * (width / unit) * 0.9,
        y: cy + Math.sin(angle) * orbit,
        r: 1 + (i % 3) * 0.4,
        color: color.text,
        alpha: 0.1 * breath,
      });
    }

    // Spokes.
    for (const node of nodes) {
      shapes.push({
        kind: "line",
        x1: cx + Math.cos(Math.atan2(node.y - cy, node.x - cx)) * r * 1.65,
        y1: cy + Math.sin(Math.atan2(node.y - cy, node.x - cx)) * r * 1.65,
        x2: node.x,
        y2: node.y,
        width: 1,
        color: node.active ? color.brand : color.text,
        alpha: (node.active ? 0.4 : 0.08) * breath,
      });
    }

    // The core: layered translucent rings.
    shapes.push({
      kind: "dot",
      x: cx,
      y: cy,
      r: r * 0.42,
      color: color.brand,
      alpha: 0.16 * breath,
    });
    shapes.push({
      kind: "dot",
      x: cx,
      y: cy,
      r: r * 0.16,
      color: color.brand,
      alpha: 0.85 * breath,
    });
    arc(r * 0.62, t * 0.5, TAU * 0.72, 2, color.brand, 0.8);
    arc(r * 0.84, -t * 0.31, TAU * 0.58, 7, color.brand, 0.18);
    arc(r * 0.84, -t * 0.31 + TAU * 0.64, TAU * 0.2, 7, color.danger, 0.18);
    arc(r, t * 0.17, TAU * 0.33, 1, color.warning, 0.55);
    arc(r, t * 0.17 + TAU * 0.5, TAU * 0.33, 1, color.danger, 0.45);
    arc(r * 1.22, -t * 0.09, TAU * 0.9, 12, color.text, 0.04);
    arc(r * 1.42, t * 0.05, TAU, 1, color.text, 0.14);

    // One ring segment per open session, aimed at its node.
    for (const node of this.sessions.values()) {
      const target = at.get(node);
      if (!target) continue;
      const aim = Math.atan2(target.y - cy, target.x - cx);
      arc(r * 1.55, aim - 0.22, 0.44, 5, color.brand, 0.9);
    }

    // Calls still running: a standing dashed pulse.
    for (const call of this.running.values()) {
      const target = at.get(call.node);
      if (!target) continue;
      for (let i = 0; i < 3; i++) {
        const k = this.sleeping ? (i + 1) / 4 : ((now - call.start) / 1400 + i / 3) % 1;
        shapes.push({
          kind: "dot",
          x: cx + (target.x - cx) * k,
          y: cy + (target.y - cy) * k,
          r: 2,
          color: color.brand,
          alpha: 0.7 * breath,
        });
      }
    }

    if (!this.sleeping) {
      for (const pulse of this.pulses) {
        const target = at.get(pulse.node);
        if (!target) continue;
        const head = (now - pulse.start) / pulse.travel;
        const tail = Math.max(0, head - (0.08 + pulse.weight * 0.3));
        shapes.push({
          kind: "line",
          x1: cx + (target.x - cx) * tail,
          y1: cy + (target.y - cy) * tail,
          x2: cx + (target.x - cx) * head,
          y2: cy + (target.y - cy) * head,
          width: 2 + pulse.weight * 4,
          color: color.brand,
          alpha: 0.35 + pulse.weight * 0.65,
        });
      }
    }

    // Nodes.
    const size = Math.max(9, unit * 0.018);
    for (const node of nodes) {
      const points: number[] = [];
      const sides = node.kind === "project" ? 6 : 4;
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * TAU;
        points.push(node.x + Math.cos(a) * size, node.y + Math.sin(a) * size);
      }
      const tone = node.active ? color.brand : color.text;
      shapes.push({
        kind: "poly",
        points,
        color: tone,
        alpha: (node.active ? 0.5 : 0.08) * breath,
        fill: true,
        width: 0,
      });
      shapes.push({
        kind: "poly",
        points,
        color: tone,
        alpha: (node.active ? 1 : 0.35) * breath,
        fill: false,
        width: 1.5,
      });
      if (node.waiting) {
        // Yellow until resolved; steady while asleep, so nothing flashes.
        const beat = this.sleeping ? 0.4 : 0.5 + 0.5 * Math.sin(now / 220);
        shapes.push({
          kind: "arc",
          x: node.x,
          y: node.y,
          r: size * (1.7 + (this.sleeping ? 0 : beat * 0.45)),
          from: 0,
          to: TAU,
          width: 2.5,
          color: color.warning,
          alpha: 0.4 + beat * 0.6,
        });
      }
    }

    if (!this.sleeping) {
      for (const burst of this.bursts) {
        const target = at.get(burst.node);
        if (!target) continue;
        const error = burst.kind === "error";
        const k = (now - burst.start) / (error ? FLARE_MS : BURST_MS);
        const rays = error ? 12 : 8;
        const reach = size * (error ? 6 : 3.4);
        for (let i = 0; i < rays; i++) {
          const a = (i / rays) * TAU;
          const inner = size * 1.2 + k * reach * 0.7;
          const outer = inner + size * (error ? 2 : 0.9) * (1 - k);
          shapes.push({
            kind: "line",
            x1: target.x + Math.cos(a) * inner,
            y1: target.y + Math.sin(a) * inner,
            x2: target.x + Math.cos(a) * outer,
            y2: target.y + Math.sin(a) * outer,
            width: error ? 3 : 1.5,
            color: error ? color.danger : color.brandText,
            alpha: 1 - k,
          });
        }
        if (error) {
          shapes.push({
            kind: "dot",
            x: target.x,
            y: target.y,
            r: size * (1 + k * 3),
            color: color.danger,
            alpha: 0.4 * (1 - k),
          });
        }
      }
    }

    // Scheduled jobs orbit their node and arrive at run time.
    for (const job of this.jobs.values()) {
      const target = at.get(job.node);
      if (!target) continue;
      const total = Math.max(1, job.runAt - job.created);
      const left = Math.max(0, Math.min(1, (job.runAt - now) / total));
      const orbit = size * (1.6 + left * 3);
      const angle = target.angle + left * TAU;
      shapes.push({
        kind: "arc",
        x: target.x,
        y: target.y,
        r: orbit,
        from: angle,
        to: angle + 0.9,
        width: 1,
        color: color.warning,
        alpha: 0.35 * breath,
      });
      shapes.push({
        kind: "dot",
        x: target.x + Math.cos(angle) * orbit,
        y: target.y + Math.sin(angle) * orbit,
        r: 3,
        color: color.warning,
        alpha: 0.9 * breath,
      });
    }

    return { shapes, nodes, core: { x: cx, y: cy, r } };
  }
}
