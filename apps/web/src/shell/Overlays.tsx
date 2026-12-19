/** Things that sit above every page: the sleep banner, notices, link confirmation, dim veil. */
import { Button, Dialog } from "@sunny-os/ui";
import { useEffect } from "react";
import { VoiceControl } from "../components/Listen";
import { resolvePending, store, useApp } from "../lib/core";
import { useNow } from "../lib/hooks";
import { openExternal } from "../lib/platform";
import { navigate, useLocation } from "../lib/router";
import { useSpeaking } from "../lib/speech";

function SleepBanner() {
  const pending = useApp((s) => s.sleep?.pending);
  const now = useNow(1000);
  if (!pending) return null;
  const sleeping = pending.kind === "auto_sleep";
  const left = pending.deadline ? Math.max(0, Date.parse(pending.deadline) - now) : 0;
  return (
    <div className="banner" role="alert">
      <span>
        {sleeping
          ? `Night mode in ${Math.ceil(left / 60_000)} min.`
          : "Activity while sleeping. Switch to can't sleep?"}
      </span>
      <div className="row">
        {!sleeping && (
          <Button tone="primary" onClick={() => void resolvePending("accept")}>
            Switch
          </Button>
        )}
        <Button
          tone={sleeping ? "primary" : "secondary"}
          onClick={() => void resolvePending("cancel")}
        >
          {sleeping ? "Cancel" : "Dismiss"}
        </Button>
      </div>
    </div>
  );
}

/** The voice goes on when you leave the chat, so stopping it goes with you. Chats has its own. */
function VoiceNote() {
  const on = useSpeaking((s) => s.key !== null);
  const label = useSpeaking((s) =>
    s.blocked
      ? "Sunny has something to say"
      : s.sounding
        ? "Sunny is speaking"
        : "Sunny is about to speak",
  );
  const { path } = useLocation();
  if (!on || path.startsWith("/chats")) return null;
  return (
    <section className="notice voice-note tone-brand" aria-label="Voice">
      <span className="grow">{label}</span>
      <VoiceControl />
    </section>
  );
}

function Notices() {
  const notice = useApp((s) => s.notice);
  const alerts = useApp((s) => s.alerts);
  useEffect(() => {
    if (!notice) return;
    // Errors stay long enough to read twice.
    const timer = setTimeout(
      () => store.set({ notice: null }),
      notice.tone === "error" || notice.action ? 10_000 : 6000,
    );
    return () => clearTimeout(timer);
  }, [notice]);
  const urgent = alerts.filter((a) => a.level !== "info");
  const quiet = alerts.filter((a) => a.level === "info");
  const alertButton = (alert: (typeof alerts)[number]) => (
    <button
      type="button"
      key={alert.id}
      className={`notice tone-${alert.level === "info" ? "neutral" : "danger"}`}
      title={alert.level === "alarm" ? "Open alarms" : "Dismiss"}
      onClick={() => {
        store.set((s) => ({ alerts: s.alerts.filter((a) => a.id !== alert.id) }));
        // Opens the list, where it can be snoozed or finished.
        if (alert.level === "alarm") navigate("/alarms");
      }}
    >
      {alert.text}
    </button>
  );
  // Both live regions stay mounted, so what arrives in them is announced. Alarms, alerts and
  // errors are read out at once; the rest waits its turn.
  return (
    <div className="notices">
      <VoiceNote />
      <div role="alert" className="stack tight">
        {notice?.tone === "error" && (
          <button
            type="button"
            className="notice tone-danger"
            title="Dismiss"
            onClick={() => store.set({ notice: null })}
          >
            {notice.text}
          </button>
        )}
        {urgent.map(alertButton)}
      </div>
      <div role="status" className="stack tight">
        {notice?.tone === "info" && (
          <div className="notice-line">
            <button
              type="button"
              className="notice tone-neutral"
              title={notice.to ? "Open" : "Dismiss"}
              onClick={() => {
                store.set({ notice: null });
                if (notice.to) navigate(notice.to);
              }}
            >
              {notice.text}
            </button>
            {notice.action && (
              <Button
                onClick={() => {
                  store.set({ notice: null });
                  notice.action?.run();
                }}
              >
                {notice.action.label}
              </Button>
            )}
          </div>
        )}
        {quiet.map(alertButton)}
      </div>
    </div>
  );
}

function LinkConfirm() {
  const url = useApp((s) => s.confirmUrl);
  if (!url) return null;
  const close = () => store.set({ confirmUrl: null });
  return (
    <Dialog title="Open external link" onClose={close}>
      <p>This address came from content Sunny OS does not control.</p>
      <code className="mono token">{url}</code>
      <div className="actions">
        <Button
          tone="primary"
          onClick={() => {
            close();
            void openExternal(url);
          }}
        >
          Open
        </Button>
        <Button onClick={close}>Cancel</Button>
      </div>
    </Dialog>
  );
}

export default function Overlays() {
  const dim = useApp((s) => s.sleep?.dim ?? false);
  return (
    <>
      <SleepBanner />
      <Notices />
      <LinkConfirm />
      <div className="dim-veil" data-on={dim || undefined} aria-hidden="true" />
    </>
  );
}
