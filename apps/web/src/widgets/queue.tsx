/** The compute queue at a glance. Settings has the full list. */
import { type Schemas, unwrap } from "@sunny-os/api";
import { Empty, Skeleton, Tag, type WidgetSize } from "@sunny-os/ui";
import { useEffect } from "react";
import { api, useApp } from "../lib/core";
import { useResource } from "../lib/hooks";
import { Link } from "../lib/router";
import { queueRows } from "./queueRows";

export function QueueWidget({ size }: { size: WidgetSize }) {
  const queue = useResource(() => unwrap(api.GET("/api/queue")), "queue");
  const revision = useApp((s) => s.queueRevision);
  const { reload } = queue;

  // Core says when the queue changed; nothing here polls.
  useEffect(() => {
    if (revision) reload();
  }, [revision, reload]);

  if (!queue.data) {
    return queue.error ? <Empty>{queue.error}</Empty> : <Skeleton lines={2} />;
  }
  const { rows, running, waiting } = queueRows(queue.data.lanes, size === "L" ? 5 : 1);
  return (
    <div className="stack">
      <div className="row spread mono">
        <span className={running ? "" : "faint"}>
          {running + waiting ? `${running} running · ${waiting} waiting` : "Idle"}
        </span>
        <Link to="/settings" className="faint">
          detail
        </Link>
      </div>
      {/* The last counts stay, so say when they could not be read again. */}
      {queue.error && (
        <div className="row" role="status" title={queue.error}>
          <Tag tone="alert">not up to date</Tag>
        </div>
      )}
      {rows.map((row) => (
        <div key={row.key} className="row">
          <span className="grow truncate" title={`${row.lane}: ${row.kind}`}>
            {row.kind}
          </span>
          <Tag tone={TONES[row.priority]}>{row.priority}</Tag>
        </div>
      ))}
    </div>
  );
}

const TONES = {
  now: "sunny",
  soon: "action",
  later: "neutral",
} as const satisfies Record<Schemas["QueueItem"]["priority"], string>;
