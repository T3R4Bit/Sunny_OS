/** How the server's own updates went, from the update script on the NAS (README, "Updates"). */
import { unwrap } from "@sunny-os/api";
import { ago, ErrorState, Panel, Skeleton, Status, shortDate } from "@sunny-os/ui";
import { Fragment } from "react";
import { api } from "../lib/core";
import { useNow, useResource } from "../lib/hooks";
import { outcome, seconds, tone } from "./serverUpdate";

export default function ServerUpdates() {
  const state = useResource(() => unwrap(api.GET("/api/updates")), "server-updates");
  const now = useNow(60_000);
  const data = state.data;
  const last = data?.last;
  return (
    <Panel title="Server updates">
      {state.error ? (
        <ErrorState title="Could not load server updates." onRetry={state.reload}>
          {state.error}
        </ErrorState>
      ) : !data ? (
        <Skeleton lines={3} />
      ) : !data.configured ? (
        <p className="caption">Not set up on the server. The README's "Updates" says how.</p>
      ) : (
        <div className="stack">
          {last && (
            <p>
              <Status tone={tone(last)}>{outcome(last)}</Status>
            </p>
          )}
          {last?.finished_at && (
            <dl className="facts">
              <dt>Finished</dt>
              <dd>{ago(last.finished_at, now)}</dd>
              <dt>Restart</dt>
              <dd className="mono">{seconds(last.restart_s)}</dd>
              <dt>Healthy after</dt>
              <dd className="mono">{seconds(last.boot_s)}</dd>
              {last.revert_s != null && (
                <>
                  <dt>Going back</dt>
                  <dd className="mono">{seconds(last.revert_s)}</dd>
                </>
              )}
              <dt>In all</dt>
              <dd className="mono">{seconds(last.total_s)}</dd>
            </dl>
          )}
          {data.history.length > 1 && <span className="caption">Earlier</span>}
          {data.history.length > 1 && (
            <dl className="facts">
              {data.history.slice(1, 6).map((run) => (
                <Fragment key={run.started_at}>
                  <dt className="mono">{shortDate(run.started_at)}</dt>
                  <dd>
                    {outcome(run)} <span className="mono">{seconds(run.total_s)}</span>
                  </dd>
                </Fragment>
              ))}
            </dl>
          )}
        </div>
      )}
    </Panel>
  );
}
