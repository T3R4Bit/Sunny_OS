/** What is waiting for the models and speech servers, by class. No prompt text reaches this. */
import { type Schemas, unwrap } from "@sunny-os/api";
import { ago, ErrorState, Panel, Skeleton, Tag, type Tone } from "@sunny-os/ui";
import { useEffect } from "react";
import { api, useApp } from "../lib/core";
import { useNow, useResource } from "../lib/hooks";

type Lane = Schemas["QueueLane"];
type Item = Schemas["QueueItem"];

const TONES: Record<Item["priority"], Tone> = { now: "brand", soon: "warning", later: "neutral" };

function Row({ item, state, now }: { item: Item; state: "running" | "waiting"; now: number }) {
  const since = ago(item.since, now);
  return (
    <li className="row">
      <span className="grow truncate">{item.kind}</span>
      <span className="caption">
        {state}
        {since !== "now" && ` · since ${since}`}
      </span>
      <Tag tone={TONES[item.priority]}>{item.priority}</Tag>
    </li>
  );
}

function LaneList({ lane, now }: { lane: Lane; now: number }) {
  return (
    <section className="stack" aria-label={lane.name}>
      <h3 className="label">
        {lane.name} · {lane.slots} at a time
      </h3>
      {lane.running.length + lane.waiting.length === 0 ? (
        <span className="caption">Idle.</span>
      ) : (
        <ul className="stack">
          {(["running", "waiting"] as const).flatMap((state) =>
            lane[state].map((item, index) => (
              <Row key={`${state}-${index}`} item={item} state={state} now={now} />
            )),
          )}
        </ul>
      )}
    </section>
  );
}

export default function QueuePanel() {
  const queue = useResource(() => unwrap(api.GET("/api/queue")), "queue");
  const revision = useApp((s) => s.queueRevision);
  const now = useNow(15_000);
  const { reload } = queue;

  // Core says when the queue changed; nothing here polls.
  useEffect(() => {
    if (revision) reload();
  }, [revision, reload]);

  return (
    <Panel title="Compute queue">
      {queue.error && (
        <ErrorState title="Could not load the queue." onRetry={reload}>
          {queue.error}
        </ErrorState>
      )}
      {!queue.data && !queue.error && <Skeleton lines={3} />}
      {queue.data && (
        <div className="stack">
          {queue.data.lanes.map((lane) => (
            <LaneList key={lane.name} lane={lane} now={now} />
          ))}
          <p className="caption">
            Work you are waiting on goes first. Chat prompts and Hermes's own scheduled work do not
            pass through this queue.
          </p>
        </div>
      )}
    </Panel>
  );
}
