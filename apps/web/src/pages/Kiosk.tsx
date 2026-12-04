/** The Pi desk display: Dashboard and Observer only, touch first, plus the sleep toggle. */
import { Button, clockTime, Dialog } from "@sunny-os/ui";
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
      <header className="kiosk-bar glass">
        <nav className="row">
          <Link to="/kiosk" className="btn" aria-current={observer ? undefined : "page"}>
            Dashboard
          </Link>
          <Link to="/kiosk/observer" className="btn" aria-current={observer ? "page" : undefined}>
            Observer
          </Link>
          <Button onClick={() => setUpdating(true)}>Update</Button>
        </nav>
        <span className="mono">
          {clockTime(new Date(now))}
          {link !== "open" && <span className="stale"> · offline</span>}
        </span>
        <div className="row">
          <Button active={state === "awake"} onClick={() => void setSleep("awake")}>
            Awake
          </Button>
          <Button active={state === "sleeping"} onClick={() => void setSleep("sleeping")}>
            Sleep
          </Button>
          <Button active={state === "cant_sleep"} onClick={() => void setSleep("cant_sleep")}>
            Can't sleep
          </Button>
        </div>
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
          <div className="row">
            <Button onClick={() => setUpdating(false)}>Close</Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
