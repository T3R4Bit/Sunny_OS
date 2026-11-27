import { type ObserverSnapshot, unwrap } from "@parhelion/api";
import { clockTime, Empty } from "@parhelion/ui";
import { useEffect, useRef, useState } from "react";
import { api, useApp } from "../lib/core";
import { useMedia, useResource } from "../lib/hooks";
import { ObserverModel } from "./model";
import type { ObserverRenderer } from "./renderer";

const SLEEP_LABEL = {
  awake: "AWAKE",
  sleeping: "SLEEPING",
  cant_sleep: "CAN'T SLEEP",
  waking: "WAKING",
};

async function makeRenderer(lite: boolean): Promise<ObserverRenderer> {
  if (!lite) {
    const { PixiRenderer } = await import("./pixi");
    return new PixiRenderer();
  }
  const { CanvasRenderer } = await import("./canvas");
  return new CanvasRenderer();
}

declare global {
  interface Window {
    /** Read by the performance check. */
    __observer?: { frames: number; renderer: string };
  }
}

export default function ObserverView({ lite = false }: { lite?: boolean }) {
  const model = useRef(new ObserverModel(lite));
  const stage = useRef<HTMLDivElement>(null);
  const labels = useRef(new Map<string, HTMLSpanElement>());
  const coreLabel = useRef<HTMLSpanElement>(null);
  const [view, setView] = useState({ nodes: [] as string[], version: 0 });
  const [failed, setFailed] = useState<string | null>(null);
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  const sleep = useApp((s) => s.sleep?.state ?? "awake");
  const events = useApp((s) => s.events);
  const latency = useApp(
    (s) => (s.widgets.agent?.data as { gateway_latency_ms?: number } | null)?.gateway_latency_ms,
  );
  const snapshot = useResource<ObserverSnapshot>(
    () => unwrap(api.GET("/api/observer")),
    "observer",
  );
  const bump = useRef(() =>
    setView((v) => ({ nodes: [...model.current.nodes.keys()], version: v.version + 1 })),
  );

  useEffect(() => {
    if (!snapshot.data) return;
    model.current.setNodes(snapshot.data.nodes);
    const now = Date.now();
    for (const event of snapshot.data.events) {
      // Open approvals and future jobs are current state; the rest is history.
      const current = event.type === "approval" && event.id.startsWith("open-");
      model.current.apply(event, now, false);
      if (current) model.current.approvals.set(event.ref ?? event.id, event.node);
    }
    bump.current();
  }, [snapshot.data]);

  useEffect(() => {
    const now = Date.now();
    for (const event of events) model.current.apply(event, now);
    bump.current();
  }, [events]);

  model.current.sleeping = sleep === "sleeping";

  useEffect(() => {
    const host = stage.current;
    if (reduced || !host) return;
    let renderer: ObserverRenderer | null = null;
    let frame = 0;
    let stopped = false;
    let last = 0;
    const interval = 1000 / (lite ? 30 : 60);
    const size = { width: host.clientWidth, height: host.clientHeight };
    const observer = new ResizeObserver(([entry]) => {
      size.width = Math.round(entry!.contentRect.width);
      size.height = Math.round(entry!.contentRect.height);
      renderer?.resize(size.width, size.height);
    });

    const loop = (time: number) => {
      frame = requestAnimationFrame(loop);
      // Slack of a few ms so a 60 Hz display is not halved by timer jitter.
      if (time - last < interval - 4) return;
      last = time;
      if (!renderer || !size.width) return;
      const scene = model.current.scene(Date.now(), size.width, size.height);
      renderer.draw(scene);
      window.__observer = {
        frames: (window.__observer?.frames ?? 0) + 1,
        renderer: renderer.kind,
      };
      if (coreLabel.current) {
        const y = scene.core.y + scene.core.r * 1.75;
        coreLabel.current.style.transform = `translate(${scene.core.x}px, ${y}px) translateX(-50%)`;
      }
      for (const node of scene.nodes) {
        const label = labels.current.get(node.id);
        if (!label) continue;
        label.style.transform = `translate(${node.x}px, ${node.y}px) translate(-50%, 150%)`;
        label.dataset.state = node.waiting ? "waiting" : node.active ? "active" : "idle";
      }
    };

    const start = async () => {
      let next = await makeRenderer(lite);
      try {
        await next.mount(host);
      } catch (error) {
        if (next.kind === "canvas2d") throw error;
        // No WebGL: the Canvas2D renderer draws the same scene.
        next = await makeRenderer(true);
        await next.mount(host);
      }
      if (stopped) return next.destroy();
      renderer = next;
      renderer.resize(size.width, size.height);
      observer.observe(host);
      frame = requestAnimationFrame(loop);
    };
    start().catch((error: Error) => setFailed(error.message));
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      renderer?.destroy();
    };
  }, [lite, reduced]);

  const ticker = model.current.ticker;
  const all = model.current.place(1000, 1000);

  return (
    <div className="observer" data-sleeping={sleep === "sleeping" || undefined}>
      <h1 className="sr-only">Observer</h1>
      {reduced ? (
        <div className="observer-list">
          <p className="label">Reduced motion: list view</p>
          {all.length ? (
            <ul className="list">
              {all.map((node) => (
                <li key={node.id}>
                  <span className="grow">{node.label}</span>
                  <span className="mono faint">{node.profile}</span>
                  <span className="mono">
                    {node.waiting ? (
                      <span className="tone-action tinted">approval needed</span>
                    ) : node.active ? (
                      <span className="tone-sunny tinted">session open</span>
                    ) : (
                      "idle"
                    )}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No projects.</Empty>
          )}
        </div>
      ) : (
        <>
          <div className="observer-stage" ref={stage} aria-hidden="true" />
          <div className="observer-labels" aria-hidden="true">
            <span className="observer-core mono" ref={coreLabel}>
              SUNNY
            </span>
            {view.nodes.map((id) => (
              <span
                key={id}
                className="observer-node mono"
                ref={(el) => {
                  if (el) labels.current.set(id, el);
                  else labels.current.delete(id);
                }}
              >
                {model.current.nodes.get(id)?.label}
              </span>
            ))}
          </div>
        </>
      )}
      <div className="observer-status mono">
        <span className={sleep === "awake" ? "" : "tone-sunny tinted"}>{SLEEP_LABEL[sleep]}</span>
        <span className="faint">gateway {latency ?? snapshot.data?.latency_ms ?? "—"} ms</span>
      </div>
      {(failed || snapshot.error) && (
        <p className="observer-error empty">{failed ?? snapshot.error}</p>
      )}
      <ol className="observer-ticker mono" aria-label="Recent agent events">
        {ticker.length === 0 && <li className="faint">No agent events recorded.</li>}
        {ticker.map((event) => (
          <li
            key={`${event.id}:${event.ts}`}
            className={event.type === "error" ? "tone-alert tinted" : ""}
          >
            <span className="faint">{clockTime(event.ts)}</span>
            <span className="tone-sunny tinted">{event.project}</span>
            <span className="truncate">{event.action}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
