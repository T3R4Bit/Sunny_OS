import { Button, Panel } from "@sunny-os/ui";
import { useState } from "react";
import { report } from "../lib/core";
import { useResource } from "../lib/hooks";
import { desktopUpdate, installDesktopUpdate } from "../lib/platform";

/** The desktop app's version, and the newer one core has, if any. */
export default function AppUpdate() {
  const status = useResource(desktopUpdate, "desktop-update");
  const [busy, setBusy] = useState(false);
  const available = status.data?.available;
  return (
    <Panel title="Desktop app">
      <dl className="facts mono">
        <dt>version</dt>
        <dd>{status.data?.current ?? "..."}</dd>
        <dt>newer</dt>
        <dd>{available ?? "none"}</dd>
      </dl>
      {available && (
        <Button
          tone="action"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await installDesktopUpdate();
            } catch (error) {
              report(error);
              setBusy(false);
            }
          }}
        >
          {busy ? "Downloading" : `Install ${available} and restart`}
        </Button>
      )}
    </Panel>
  );
}
