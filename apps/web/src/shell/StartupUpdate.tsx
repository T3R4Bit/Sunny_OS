import { Button, Dialog } from "@sunny-os/ui";
import { useEffect, useState } from "react";
import { report } from "../lib/core";
import { desktopUpdate, installDesktopUpdate } from "../lib/platform";

/** Set once per run of the desktop app, so a reload of the page does not ask again. */
const ASKED = "sunny.update-asked";

/**
 * When the desktop app starts, offers the newer version core has, if any. "Not now" leaves the
 * app as it is until the next start; Settings > Desktop app installs it at any time.
 */
export default function StartupUpdate() {
  const [offer, setOffer] = useState<{ current: string; available: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (sessionStorage.getItem(ASKED)) return;
    sessionStorage.setItem(ASKED, "1");
    desktopUpdate()
      .then(({ current, available }) => {
        if (available) setOffer({ current, available });
      })
      // A failed check at start says nothing; Settings shows the reason.
      .catch(() => undefined);
  }, []);

  if (!offer) return null;
  const close = () => setOffer(null);
  return (
    <Dialog title={`Sunny OS ${offer.available} is available`} onClose={close}>
      <p>
        This app is version {offer.current}. Updating closes it, installs {offer.available} and
        opens it again.
      </p>
      <div className="actions">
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
          Update now
        </Button>
        <Button data-autofocus onClick={close} disabled={busy}>
          Not now
        </Button>
      </div>
    </Dialog>
  );
}
