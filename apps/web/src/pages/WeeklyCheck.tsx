import { type Schemas, unwrap } from "@sunny-os/api";
import { ago, Button, Empty, ErrorState, Panel, Skeleton, Status } from "@sunny-os/ui";
import { useState } from "react";
import { api, report } from "../lib/core";
import { useResource } from "../lib/hooks";

/** The Sunday check of core and the vault, and a way to run it now. */
export function WeeklyCheck() {
  const status = useResource<Schemas["WeeklyStatus"]>(
    () => unwrap(api.GET("/api/weekly-check")),
    "weekly",
  );
  const [busy, setBusy] = useState(false);
  const found = status.data?.report;
  return (
    <Panel
      title="Weekly check"
      actions={
        <Button
          size="sm"
          busy={busy}
          disabled={!status.data}
          onClick={async () => {
            setBusy(true);
            try {
              status.set(await unwrap(api.POST("/api/weekly-check")));
            } catch (error) {
              report(error);
            } finally {
              setBusy(false);
            }
          }}
        >
          Run now
        </Button>
      }
    >
      {status.error && (
        <ErrorState title="Could not load the weekly check." onRetry={status.reload}>
          {status.error}
        </ErrorState>
      )}
      {!status.data && !status.error && <Skeleton lines={4} />}
      {status.data && !found && <Empty>Not run yet. It runs on Sundays at 04:00.</Empty>}
      {found && (
        <div className="stack">
          <span className="caption">
            Checked {ago(found.created_at)}. Runs on Sundays at 04:00.
            {found.file ? ` Saved in the vault as ${found.file}.` : ""}
          </span>
          {found.sections.map((section) => (
            <section key={section.title} className="stack" aria-label={section.title}>
              <div className="row spread">
                <span className="strong">{section.title}</span>
                <Status tone={section.ok ? "ok" : "danger"}>
                  {section.ok ? "fine" : "needs a look"}
                </Status>
              </div>
              <span className="dim">{section.summary}</span>
              {section.items.length > 0 && (
                <details>
                  <summary>Show details</summary>
                  <ul>
                    {section.items.map((item, i) => (
                      // By position: the list is replaced whole, and two entries can read the same.
                      <li key={i} className="mono">
                        {item}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          ))}
        </div>
      )}
    </Panel>
  );
}
