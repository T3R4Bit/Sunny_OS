import { type Schemas, unwrap } from "@sunny-os/api";
import { ago, Button, ErrorState, Panel, Skeleton } from "@sunny-os/ui";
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
      actions={
        <Button
          size="sm"
          busy={busy}
          disabled={!data}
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
          Copy now
        </Button>
      }
    >
      {notes.error && (
        <ErrorState title="Could not read the notes copy." onRetry={notes.reload}>
          {notes.error}
        </ErrorState>
      )}
      {!data && !notes.error && <Skeleton />}
      {data && (
        <div className="stack">
          <p>
            In Obsidian choose “Open folder as vault” and pick the folder that holds{" "}
            <span className="mono">{data.folder}</span>.
          </p>
          <span className="caption">
            {data.last_copied
              ? `${data.files} notes, copied ${ago(data.last_copied)}.`
              : "Not copied yet."}{" "}
            Copied hourly. Changes made in Obsidian do not reach Hermes.
          </span>
          {data.error && <span className="tone-danger tinted">{data.error}</span>}
          {data.failed.length > 0 && (
            <span className="tone-danger tinted">Could not read: {data.failed.join(", ")}</span>
          )}
        </div>
      )}
    </Panel>
  );
}
