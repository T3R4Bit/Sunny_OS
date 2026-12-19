/** Brings a Notion export into the workspace, says what came of it, and can take it back. */
import { type Schemas, unwrap } from "@sunny-os/api";
import { Button, Dialog } from "@sunny-os/ui";
import { useState } from "react";
import { api, notify, report } from "../lib/core";

type Result = Schemas["ImportResult"];

/** Sent as the file itself: an export can be larger than a page can hold in memory as text. */
async function send(file: File, into: string, projects: boolean): Promise<Result> {
  const query = new URLSearchParams({ into, projects: String(projects) });
  const reply = await fetch(`/api/pages/import?${query}`, {
    method: "POST",
    headers: { "Content-Type": "application/zip" },
    body: file,
  });
  const said = await reply.json().catch(() => null);
  if (reply.ok) return said as Result;
  throw new Error(
    typeof said?.detail === "string" ? said.detail : `The import failed (${reply.status}).`,
  );
}

const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function ImportDialog({ onClose }: { onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [apart, setApart] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);

  if (result) return <Done result={result} onClose={onClose} />;
  return (
    <Dialog title="Import from Notion" onClose={() => !busy && onClose()}>
      <form
        className="stack"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!file) return;
          setBusy(true);
          setError("");
          try {
            setResult(await send(file, apart ? "Notion" : "", !apart));
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : String(reason));
          } finally {
            setBusy(false);
          }
        }}
      >
        <ol className="steps">
          <li>
            In Notion on a computer, open Settings, General, then{" "}
            <b>Export all workspace content</b>.
          </li>
          <li>
            Choose <b>Markdown &amp; CSV</b> and turn on <b>Include private pages</b>. It is off at
            first.
          </li>
          <li>Notion emails a link to a zip file. Download it and pick it here.</li>
        </ol>
        <label className="field">
          The zip file
          <input
            type="file"
            accept=".zip,application/zip"
            disabled={busy}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setError("");
            }}
          />
          <span className="field-hint">
            One page also works: in its ••• menu choose Export, with subpages.
          </span>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={apart}
            disabled={busy}
            onChange={(e) => setApart(e.target.checked)}
          />
          <span>Keep it all in one page called Notion</span>
        </label>
        <p className="caption">
          {apart
            ? "Nothing is mixed with your own pages."
            : "Pages go to the top of the workspace, and a database called Projects joins your projects."}{" "}
          Nothing here is overwritten, and pages from an earlier import are skipped.
        </p>
        {error && (
          <p className="state-error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <Button type="submit" tone="primary" busy={busy} disabled={!file}>
            {busy ? "Importing" : "Import"}
          </Button>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Done({ result, onClose }: { result: Result; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const parts = [
    result.databases > 0 && count(result.databases, "database"),
    result.projects > 0 && count(result.projects, "project"),
    result.files > 0 && count(result.files, "file"),
  ].filter(Boolean);
  const missed = result.skipped.length + (result.more ?? 0);
  return (
    <Dialog title="Import from Notion" onClose={() => !busy && onClose()}>
      <div className="stack" role="status">
        <p>
          <strong>
            {result.pages ? `Brought in ${count(result.pages, "page")}.` : "There was nothing new."}
          </strong>{" "}
          {parts.length > 0 && `Among them or with them: ${parts.join(", ")}.`}
        </p>
        {result.kept > 0 && (
          <p>
            {count(result.kept, "page")} from an earlier import {result.kept === 1 ? "was" : "were"}{" "}
            left as {result.kept === 1 ? "it is" : "they are"}.
          </p>
        )}
        {missed > 0 && (
          <details>
            <summary>{count(missed, "thing")} could not be brought in</summary>
            <ul className="list scroll import-missed">
              {result.skipped.map((line) => (
                <li key={line}>{line}</li>
              ))}
              {!!result.more && <li>And {result.more.toLocaleString()} more.</li>}
            </ul>
          </details>
        )}
      </div>
      <div className="actions">
        <Button tone="primary" disabled={busy} onClick={onClose}>
          Done
        </Button>
        {result.roots.length > 0 && (
          <Button
            busy={busy}
            onClick={async () => {
              setBusy(true);
              try {
                for (const path of result.roots) {
                  await unwrap(api.POST("/api/pages/trash", { body: { path } }));
                }
                notify("The imported pages are in the trash.");
                onClose();
              } catch (reason) {
                report(reason);
                setBusy(false);
              }
            }}
          >
            Take it back
          </Button>
        )}
      </div>
    </Dialog>
  );
}
