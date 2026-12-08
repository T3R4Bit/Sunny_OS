/** The Pi desk display: Dashboard and Observer only, touch first, plus the sleep toggle. */
import { Button, clockTime, Dialog, Segmented, Status } from "@sunny-os/ui";
import { lazy, Suspense, useEffect, useState } from "react";
import { setSleep, useApp } from "../lib/core";
import { useNow } from "../lib/hooks";
import { Link, useLocation } from "../lib/router";
import Dashboard from "./Dashboard";
import { PiUpdateControls } from "./PiUpdate";

const Observer = lazy(() => import("./Observer"));

export default function Kiosk() {
  const { path } = useLocation();
  const observer = path.startsWith("/kiosk/observer");
  const state = useApp((s) => s.sleep?.state ?? "awake");
  const link = useApp((s) => s.link);
  const now = useNow(10_000);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    document.documentElement.classList.add("lite");
    return () => document.documentElement.classList.remove("lite");
  }, []);

  return (
    <div className="kiosk">
      <header className="kiosk-bar">
        <nav className="row">
          <Link to="/kiosk" className="btn" aria-current={observer ? undefined : "page"}>
            Dashboard
          </Link>
          <Link to="/kiosk/observer" className="btn" aria-current={observer ? "page" : undefined}>
            Observer
          </Link>
          <Button onClick={() => setUpdating(true)}>Update</Button>
        </nav>
        <span className="row">
          <span className="mono">{clockTime(new Date(now))}</span>
          {link !== "open" && <Status tone="danger">offline</Status>}
        </span>
        <Segmented<"awake" | "sleeping" | "cant_sleep">
          label="Sleep state"
          value={state === "waking" ? "awake" : state}
          options={[
            { value: "awake", label: "Awake" },
            { value: "sleeping", label: "Sleep" },
            { value: "cant_sleep", label: "Can't sleep" },
          ]}
          onChange={(next) => void setSleep(next)}
        />
      </header>
      <main className="kiosk-main">
        {observer ? (
          <Suspense fallback={null}>
            <Observer lite />
          </Suspense>
        ) : (
          <Dashboard kiosk />
        )}
      </main>
      {updating && (
        <Dialog title="Update this screen" onClose={() => setUpdating(false)}>
          <PiUpdateControls screen />
          <div className="actions">
            <Button tone="ghost" onClick={() => setUpdating(false)}>
              Close
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
