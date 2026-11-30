import { type Schemas, unwrap } from "@sunny-os/api";
import { ago, Button, Empty, Panel, Skeleton } from "@sunny-os/ui";
import { useState } from "react";
import { api, report } from "../lib/core";
import { useResource } from "../lib/hooks";

/** Where the copy of Hermes's notes is, for opening in Obsidian. */
export function HermesNotes() {
  const notes = useResource<Schemas["NotesStatus"]>(
    () => unwrap(api.GET("/api/hermes/notes")),
    "notes",
  );
  const [busy, setBusy] = useState(false);
  const data = notes.data;
  return (
    <Panel
      title="Hermes notes for Obsidian"
      className="span-all"
      actions={
        <Button
          disabled={busy || !data}
          onClick={async () => {
            setBusy(true);
            try {
              notes.set(await unwrap(api.POST("/api/hermes/notes")));
            } catch (error) {
              report(error);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Copying…" : "Copy now"}
        </Button>
      }
    >
      {notes.error && <Empty>{notes.error}</Empty>}
      {!data && !notes.error && <Skeleton />}
      {data && (
        <div className="stack">
          <p>
            In Obsidian choose “Open folder as vault” and pick the folder that holds{" "}
            <span className="mono">{data.folder}</span>.
          </p>
          <span className="mono faint">
            {data.last_copied
              ? `${data.files} notes, copied ${ago(data.last_copied)}.`
              : "Not copied yet."}{" "}
            Copied hourly. Changes made in Obsidian do not reach Hermes.
          </span>
          {data.error && <span className="tone-alert tinted">{data.error}</span>}
          {data.failed.length > 0 && (
            <span className="tone-alert tinted">Could not read: {data.failed.join(", ")}</span>
          )}
        </div>
      )}
    </Panel>
  );
}
