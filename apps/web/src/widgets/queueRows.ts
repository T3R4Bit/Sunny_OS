import type { Schemas } from "@sunny-os/api";

type Lane = Schemas["QueueLane"];

/** Counts over every server, and the first few items: running work, then what is next. */
export function queueRows(lanes: Lane[], most: number) {
  const items = (state: "running" | "waiting") =>
    lanes.flatMap((lane) =>
      lane[state].map((item, index) => ({
        ...item,
        lane: lane.name,
        key: `${lane.name}-${state}-${index}`,
      })),
    );
  const running = items("running");
  const waiting = items("waiting");
  return {
    rows: [...running, ...waiting].slice(0, most),
    running: running.length,
    waiting: waiting.length,
  };
}
