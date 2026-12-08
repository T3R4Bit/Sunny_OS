/** Subagents Hermes is running, with their output and the controls Hermes allows. */
import { type Schemas, unwrap } from "@sunny-os/api";
import {
  ago,
  Button,
  Confirm,
  Dialog,
  Empty,
  ErrorState,
  Panel,
  Skeleton,
  Tag,
} from "@sunny-os/ui";
import { useEffect, useState } from "react";
import { api, notify, report, useScope } from "../lib/core";
import { useResource } from "../lib/hooks";
import { Link } from "../lib/router";

type Child = Schemas["Subagent"];
type Open = { kind: "output" | "redirect" | "stop"; child: Child };

const REFRESH = 3000;
const path = (id: string) => ({ params: { path: { subagent_id: id } } });

export default function Agents() {
  const writable = useScope("chat");
  const list = useResource(() => unwrap(api.GET("/api/subagents")), "subagents");
  const [open, setOpen] = useState<Open | null>(null);
  const [pausing, setPausing] = useState(false);
  const { reload, data, loading } = list;
  // The next request waits for this one, so a slow Hermes still gets its answer shown.
  useEffect(() => {
    if (loading) return;
    const timer = setTimeout(reload, REFRESH);
    return () => clearTimeout(timer);
  }, [loading, reload]);

  const pause = async () => {
    setPausing(true);
    try {
      await unwrap(api.POST("/api/subagents/pause", { body: { paused: !data?.paused } }));
      reload();
    } catch (error) {
      report(error);
    } finally {
      setPausing(false);
    }
  };
  const stop = async (child: Child) => {
    try {
      await unwrap(api.POST("/api/subagents/{subagent_id}/stop", path(child.id)));
      setOpen(null);
      reload();
    } catch (error) {
      report(error);
    }
  };

  return (
    <div className="page narrow">
      <header className="page-head">
        <h1>Subagents</h1>
        {writable && data && (
          <Button active={data.paused} busy={pausing} onClick={() => void pause()}>
            {data.paused ? "Allow new subagents" : "Pause new subagents"}
          </Button>
        )}
      </header>
      {list.error && !data && (
        <ErrorState title="Could not reach Hermes for subagents." onRetry={reload}>
          {list.error}
        </ErrorState>
      )}
      {!data && !list.error && (
        <Panel>
          <Skeleton lines={4} />
        </Panel>
      )}
      {data && (
        <Panel
          title={`${data.subagents.length} running`}
          actions={data.paused && <Tag tone="warning">new subagents paused</Tag>}
        >
          {data.subagents.length === 0 ? (
            <Empty>No subagents are running.</Empty>
          ) : (
            <ul className="list loose">
              {data.subagents.map((child) => (
                <li key={child.id} className="stack subagent" data-depth={Math.min(child.depth, 2)}>
                  <div className="row wrap">
                    <Tag tone="brand">{child.status}</Tag>
                    <span className="grow">{child.goal || "No goal given"}</span>
                  </div>
                  <div className="caption">
                    {child.session_id ? (
                      <Link className="link" to={`/chats/${encodeURIComponent(child.session_id)}`}>
                        {child.session_title}
                      </Link>
                    ) : (
                      "session not attached"
                    )}
                    {child.model && ` · ${child.model}`}
                    {` · ${child.tool_count} tool calls`}
                    {child.last_tool && ` · last ${child.last_tool}`}
                    {child.started_at && ` · started ${ago(child.started_at)}`}
                  </div>
                  {writable && child.controllable && (
                    <div className="row-actions">
                      <Button size="sm" onClick={() => setOpen({ kind: "output", child })}>
                        Output
                      </Button>
                      {child.can_redirect && (
                        <Button
                          tone="ghost"
                          size="sm"
                          onClick={() => setOpen({ kind: "redirect", child })}
                        >
                          Redirect
                        </Button>
                      )}
                      <Button
                        tone="ghost"
                        size="sm"
                        onClick={() => setOpen({ kind: "stop", child })}
                      >
                        Stop
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="caption">
            Hermes runs up to {data.max_concurrent} at once. Pausing applies to all of Hermes;
            running subagents carry on.
          </p>
        </Panel>
      )}
      {open?.kind === "output" && <Output child={open.child} onClose={() => setOpen(null)} />}
      {open?.kind === "redirect" && <Redirect child={open.child} onClose={() => setOpen(null)} />}
      {open?.kind === "stop" && (
        <Confirm
          title="Stop this subagent?"
          confirm="Stop"
          onClose={() => setOpen(null)}
          onConfirm={() => stop(open.child)}
        >
          <p>{open.child.goal || "No goal given"}</p>
          <p className="caption">Its work so far stays in its session.</p>
        </Confirm>
      )}
    </div>
  );
}

function Output({ child, onClose }: { child: Child; onClose: () => void }) {
  const output = useResource(
    () => unwrap(api.GET("/api/subagents/{subagent_id}/output", path(child.id))),
    `output:${child.id}`,
  );
  return (
    <Dialog title="Subagent output" onClose={onClose}>
      {output.error && (
        <ErrorState title="Could not read the output." onRetry={output.reload}>
          {output.error}
        </ErrorState>
      )}
      {!output.data && !output.error && <Skeleton lines={5} />}
      {output.data &&
        (output.data.available ? (
          <>
            {output.data.truncated && <p className="caption">Showing the end only.</p>}
            <pre className="mono preview wrapped">{output.data.text}</pre>
          </>
        ) : (
          <Empty>No output yet.</Empty>
        ))}
      <div className="actions">
        <Button onClick={output.reload}>Refresh</Button>
        <Button tone="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
    </Dialog>
  );
}

function Redirect({ child, onClose }: { child: Child; onClose: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const { status } = await unwrap(
        api.POST("/api/subagents/{subagent_id}/redirect", {
          ...path(child.id),
          body: { text: text.trim() },
        }),
      );
      if (status === "queued") {
        notify("Queued. The subagent reads it after its current step, if it has one left.");
        onClose();
      } else {
        notify("Hermes did not accept it. The subagent may have finished.");
      }
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="Redirect subagent" onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <p className="dim">{child.goal}</p>
        <label className="field">
          New instruction
          <textarea
            rows={4}
            maxLength={4000}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <div className="actions">
          <Button type="submit" tone="primary" busy={busy} disabled={!text.trim()}>
            Send
          </Button>
          <Button tone="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
