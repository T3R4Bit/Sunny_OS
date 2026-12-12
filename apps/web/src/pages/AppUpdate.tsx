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
      <dl className="facts">
        <dt>Version</dt>
        <dd className="mono">{status.data?.current ?? "…"}</dd>
        <dt>Newer</dt>
        <dd className="mono">{available ?? "none"}</dd>
      </dl>
      {available && (
        <Button
          tone="primary"
          busy={busy}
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
          Install {available} and restart
        </Button>
      )}
    </Panel>
  );
}
