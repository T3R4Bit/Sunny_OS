import {
  type DeviceRow,
  type Schemas,
  type SettingsInfo,
  type SleepLog,
  unwrap,
} from "@sunny-os/api";
import {
  ago,
  Button,
  Confirm,
  clockTime,
  Dialog,
  Empty,
  ErrorState,
  Panel,
  Skeleton,
  Status,
  shortDate,
  Tag,
} from "@sunny-os/ui";
import { Markdown } from "@sunny-os/ui/markdown";
import { type ReactNode, useEffect, useState } from "react";
import { api, confirmLink, report, signedOut, useApp, useScope } from "../lib/core";
import { useResource } from "../lib/hooks";
import { clearDesktopCredentials, isDesktop } from "../lib/platform";
import { useLocation } from "../lib/router";
import AppUpdate from "./AppUpdate";
import { HermesNotes } from "./HermesNotes";
import Integrations from "./Integrations";
import { DefaultModel } from "./ModelPicker";
import Notifications from "./Notifications";
import { PiUpdateControls } from "./PiUpdate";
import QueuePanel from "./QueuePanel";
import ServerUpdates from "./ServerUpdates";
import { VoicePanel } from "./VoiceSettings";
import { WeeklyCheck } from "./WeeklyCheck";

type Preset = Schemas["DeviceCreate"]["preset"];
type StateName = Schemas["Correction"]["state"];

/** The sections, in page order. Their ids are the addresses: /settings#sleep. */
const SECTIONS = [
  { id: "connections", title: "Connections" },
  { id: "voice", title: "Voice" },
  { id: "notifications", title: "Notifications" },
  { id: "sleep", title: "Sleep" },
  { id: "night", title: "Night jobs" },
  { id: "models", title: "Models and compute" },
  { id: "devices", title: "Devices and sign-ins" },
  { id: "about", title: "This installation" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

function Section({ id, note, children }: { id: SectionId; note?: ReactNode; children: ReactNode }) {
  const title = SECTIONS.find((s) => s.id === id)!.title;
  return (
    <section id={id} className="settings-section">
      <header>
        <h2 className="section-title">{title}</h2>
        {note && <p className="caption">{note}</p>}
      </header>
      {children}
    </section>
  );
}

export default function Settings() {
  const admin = useScope("admin");
  const chat = useScope("chat");
  const { hash } = useLocation();
  const [leaving, setLeaving] = useState(false);
  const info = useResource<SettingsInfo>(() => unwrap(api.GET("/api/settings")), "settings");

  // An address with a section in it opens at that section.
  useEffect(() => {
    if (hash) document.getElementById(hash)?.scrollIntoView({ block: "start" });
  }, [hash]);

  return (
    <div className="page">
      <header className="page-head">
        <h1>Settings</h1>
        <Button
          busy={leaving}
          onClick={async () => {
            setLeaving(true);
            try {
              await unwrap(api.POST("/api/auth/logout"));
              if (isDesktop) await clearDesktopCredentials();
              await signedOut();
            } catch (error) {
              report(error);
              setLeaving(false);
            }
          }}
        >
          Sign out
        </Button>
      </header>
      <div className="settings">
        <nav className="settings-nav" aria-label="Settings sections">
          {SECTIONS.filter((s) => admin || s.id !== "devices").map((s) => (
            <a key={s.id} href={`#${s.id}`} aria-current={hash === s.id || undefined}>
              {s.title}
            </a>
          ))}
        </nav>
        <div className="settings-body">
          <Section id="connections" note="What Sunny reads from, and whether it is working.">
            <Integrations />
          </Section>
          <Section id="voice">
            <VoicePanel />
          </Section>
          <Section id="notifications">
            <Notifications />
          </Section>
          <Section id="sleep">
            <SleepPanel
              editable={chat}
              admin={admin}
              alarm={info.data?.wake_alarm ?? ""}
              onAlarm={info.set}
            />
          </Section>
          <Section id="night" note="Work done while you sleep, within the night budget.">
            <NightPanel writable={chat} />
            {admin && <WeeklyCheck />}
          </Section>
          <Section id="models">
            {admin && <DefaultModel />}
            <QueuePanel />
            {admin && <HermesNotes />}
          </Section>
          {admin && (
            <Section id="devices">
              <Panel title="Pi screen">
                <PiUpdateControls />
              </Panel>
              <Devices />
            </Section>
          )}
          <Section id="about">
            {isDesktop && <AppUpdate />}
            <ServerUpdates />
            <Panel title="Core">
              {info.error ? (
                <ErrorState title="Could not load settings." onRetry={info.reload}>
                  {info.error}
                </ErrorState>
              ) : info.data ? (
                <dl className="facts">
                  <dt>Version</dt>
                  <dd className="mono">{info.data.version}</dd>
                  <dt>Hermes tag</dt>
                  <dd className="mono">{info.data.hermes_tag}</dd>
                  <dt>Timezone</dt>
                  <dd className="mono">{info.data.timezone}</dd>
                  <dt>Vault</dt>
                  <dd className="mono">{info.data.vault_dir}</dd>
                  <dt>Day budget</dt>
                  <dd className="mono">${info.data.day_budget_usd.toFixed(2)}</dd>
                  <dt>Night budget</dt>
                  <dd className="mono">${info.data.night_budget_usd.toFixed(2)}</dd>
                </dl>
              ) : (
                <Skeleton lines={6} />
              )}
            </Panel>
          </Section>
        </div>
      </div>
    </div>
  );
}

function SleepPanel({
  editable,
  admin,
  alarm,
  onAlarm,
}: {
  editable: boolean;
  admin: boolean;
  alarm: string;
  onAlarm: (info: SettingsInfo) => void;
}) {
  const log = useResource<SleepLog>(() => unwrap(api.GET("/api/sleep/log")), "sleep-log");
  const [editing, setEditing] = useState<number | null>(null);
  const [state, setState] = useState<StateName>("sleeping");
  const [when, setWhen] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const saveAlarm = async (value: string) => {
    setSaved(false);
    try {
      onAlarm(await unwrap(api.PATCH("/api/settings", { body: { wake_alarm: value } })));
      setSaved(true);
    } catch (error) {
      report(error);
    }
  };
  return (
    <Panel
      title="Sleep log"
      actions={
        log.data && (
          <span className="caption">
            Usual{" "}
            <span className="mono">
              {clockTime(`1970-01-01T${log.data.bedtime}`)}–
              {clockTime(`1970-01-01T${log.data.wake_time}`)}
            </span>
            , learned from {log.data.learned_from_nights} nights
          </span>
        )
      }
    >
      <div className="row wrap">
        <label className="field">
          Wake alarm
          <input
            type="time"
            key={alarm}
            defaultValue={alarm}
            disabled={!admin}
            onBlur={(e) => e.target.value !== alarm && void saveAlarm(e.target.value)}
          />
        </label>
        <span className="caption" role="status">
          {saved ? "Saved. " : ""}The morning debrief is prepared 10 minutes before.
        </span>
      </div>
      {log.error && (
        <ErrorState title="Could not load the sleep log." onRetry={log.reload}>
          {log.error}
        </ErrorState>
      )}
      {log.data?.transitions.length === 0 && <Empty>No transitions recorded.</Empty>}
      {!!log.data?.transitions.length && (
        <div className="table-scroll log">
          <table className="data">
            <thead>
              <tr>
                <th>When</th>
                <th>Change</th>
                <th className="num">Score</th>
                <th>Reason and signals</th>
                <th>Correction</th>
              </tr>
            </thead>
            <tbody>
              {log.data.transitions.map((t) => (
                <tr key={t.id}>
                  <td className="mono">
                    {shortDate(t.ts)} {clockTime(t.ts)}
                  </td>
                  <td className="mono">
                    {t.from_state} → {t.to_state}
                  </td>
                  <td className="mono num">{t.score.toFixed(2)}</td>
                  <td>
                    {t.reason}
                    <div className="caption">{t.signals.join(" · ")}</div>
                  </td>
                  <td>
                    {t.corrected_state && t.corrected_ts ? (
                      <span className="tone-warning tinted">
                        {t.corrected_state}{" "}
                        <span className="mono">{clockTime(t.corrected_ts)}</span> {t.note}
                      </span>
                    ) : (
                      editable && (
                        <Button
                          tone="ghost"
                          size="sm"
                          onClick={() => {
                            setEditing(t.id);
                            setState(t.to_state as StateName);
                            setWhen(t.ts.slice(0, 16));
                            setNote("");
                          }}
                        >
                          Correct
                        </Button>
                      )
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing !== null && (
        <Dialog title="Correct this entry" onClose={() => setEditing(null)}>
          <form
            className="stack"
            onSubmit={async (event) => {
              event.preventDefault();
              setSaving(true);
              try {
                log.set(
                  await unwrap(
                    api.POST("/api/sleep/log/{transition_id}/correct", {
                      params: { path: { transition_id: editing } },
                      body: { state, ts: when, note },
                    }),
                  ),
                );
                setEditing(null);
              } catch (error) {
                report(error);
              } finally {
                setSaving(false);
              }
            }}
          >
            <label className="field">
              What actually happened
              <select value={state} onChange={(e) => setState(e.target.value as StateName)}>
                <option value="sleeping">sleeping</option>
                <option value="awake">awake</option>
                <option value="waking">waking</option>
                <option value="cant_sleep">can't sleep</option>
              </select>
            </label>
            <label className="field">
              At
              <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
            </label>
            <label className="field">
              Note
              <input type="text" value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <div className="actions">
              <Button type="submit" tone="primary" busy={saving}>
                Save correction
              </Button>
              <Button tone="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </Panel>
  );
}

function NightPanel({ writable }: { writable: boolean }) {
  const night = useResource(() => unwrap(api.GET("/api/night")), "night");
  const [topic, setTopic] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Panel title="Night jobs and research">
      {night.error && (
        <ErrorState title="Could not load night jobs." onRetry={night.reload}>
          {night.error}
        </ErrorState>
      )}
      {!night.data && !night.error && <Skeleton lines={5} />}
      {night.data && (
        <div className="split">
          <div className="group">
            <h3 className="label">Recent runs</h3>
            {night.data.runs.length ? (
              <ul className="list">
                {night.data.runs.slice(0, 12).map((r) => (
                  <li key={r.id}>
                    <span className="mono faint">{shortDate(r.night)}</span>
                    <span className="grow mono">{r.job}</span>
                    <span className="mono faint">${r.spend_usd.toFixed(4)}</span>
                    <Status tone={r.status === "ok" ? "ok" : "danger"}>{r.status}</Status>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>No night jobs recorded.</Empty>
            )}
          </div>
          <div className="group">
            <h3 className="label">Research queue</h3>
            {writable && (
              <form
                className="stack"
                onSubmit={async (event) => {
                  event.preventDefault();
                  setBusy(true);
                  try {
                    await unwrap(
                      api.POST("/api/research", {
                        body: { topic, urls: url.trim() ? url.trim().split(/\s+/) : [] },
                      }),
                    );
                    setTopic("");
                    setUrl("");
                    night.reload();
                  } catch (error) {
                    report(error);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <label className="field">
                  Topic
                  <input
                    type="text"
                    aria-label="Research topic"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                  />
                </label>
                <label className="field">
                  Sources
                  <input
                    type="text"
                    aria-label="Source addresses"
                    placeholder="Links (optional; searched if left empty)"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                  />
                </label>
                <div className="actions">
                  <Button type="submit" busy={busy} disabled={topic.trim().length < 3}>
                    Queue for tonight
                  </Button>
                </div>
              </form>
            )}
            {night.data.research.length > 0 ? (
              <ul className="list">
                {night.data.research.slice(0, 8).map((r) => (
                  <li key={r.id}>
                    <details className="grow">
                      <summary className="truncate">{r.topic}</summary>
                      {r.summary ? <Markdown text={r.summary} onLink={confirmLink} /> : null}
                      {r.status === "done" &&
                        r.urls?.map((source) => (
                          <p key={source} className="mono faint truncate">
                            {source}
                          </p>
                        ))}
                    </details>
                    <Tag tone={r.status === "queued" ? "warning" : "neutral"}>{r.status}</Tag>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>Nothing queued.</Empty>
            )}
          </div>
        </div>
      )}
    </Panel>
  );
}

function Devices() {
  const devices = useResource<DeviceRow[]>(() => unwrap(api.GET("/api/devices")), "devices");
  const mine = useApp((s) => s.session?.device_id);
  const [name, setName] = useState("");
  const [preset, setPreset] = useState<Preset>("phone");
  const [key, setKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<DeviceRow | null>(null);
  const live = devices.data?.filter((d) => !d.revoked_at) ?? [];
  return (
    <Panel title="Sign-ins and keys">
      <form
        className="row wrap"
        onSubmit={async (event) => {
          event.preventDefault();
          setCreating(true);
          try {
            const made = await unwrap(api.POST("/api/devices", { body: { name, preset } }));
            setKey(made.token);
            setCopied(false);
            setName("");
            devices.reload();
          } catch (error) {
            report(error);
          } finally {
            setCreating(false);
          }
        }}
      >
        <input
          type="text"
          aria-label="Key name"
          placeholder="Key name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <select
          aria-label="Key type"
          value={preset}
          onChange={(e) => setPreset(e.target.value as Preset)}
        >
          <option value="phone">iPhone shortcuts (signals only)</option>
          <option value="kiosk">Pi screen (kiosk only)</option>
          <option value="updater">Pi updater (updates only)</option>
          <option value="assistant">Assistant: Sunny or Claude (workspace only)</option>
        </select>
        <Button type="submit" tone="primary" busy={creating} disabled={!name.trim()}>
          Create key
        </Button>
      </form>
      {devices.error && (
        <ErrorState title="Could not load devices." onRetry={devices.reload}>
          {devices.error}
        </ErrorState>
      )}
      <div className="table-scroll log">
        <table className="data">
          <thead>
            <tr>
              <th>Name</th>
              <th>Access</th>
              <th>Last seen</th>
              <th>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {live.map((d) => (
              <tr key={d.id}>
                <td>
                  <span className="row wrap">
                    {d.name}
                    {d.id === mine && <Tag tone="brand">this one</Tag>}
                  </span>
                </td>
                <td>
                  <span className="row wrap">
                    {d.kind === "session" ? (
                      <Tag>signed in</Tag>
                    ) : (
                      d.scopes.map((s) => <Tag key={s}>{s}</Tag>)
                    )}
                  </span>
                </td>
                <td>
                  <span className="mono">{ago(d.last_seen)}</span>
                  {d.last_ip && <div className="caption mono">{d.last_ip}</div>}
                </td>
                <td className="right">
                  <Button tone="ghost" size="sm" onClick={() => setRevoking(d)}>
                    {d.kind === "session" ? "Sign out" : "Revoke"}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {revoking && (
        <Confirm
          title={revoking.kind === "session" ? "Sign out this device?" : "Revoke this key?"}
          confirm={revoking.kind === "session" ? "Sign out" : "Revoke"}
          onClose={() => setRevoking(null)}
          onConfirm={async () => {
            try {
              await unwrap(
                api.DELETE("/api/devices/{device_id}", {
                  params: { path: { device_id: revoking.id } },
                }),
              );
              setRevoking(null);
              devices.reload();
            } catch (error) {
              report(error);
            }
          }}
        >
          <p>
            {revoking.name}
            {revoking.id === mine
              ? " is the device you are using. You will need to sign in again."
              : revoking.kind === "session"
                ? " will need to sign in again."
                : " stops working at once. Anything using it needs a new key."}
          </p>
        </Confirm>
      )}
      {key && (
        <Dialog title="Key, shown once" onClose={() => setKey(null)}>
          <p className="dim">Copy it now. It cannot be shown again.</p>
          <code className="mono token">{key}</code>
          <div className="actions">
            <Button
              tone="primary"
              onClick={() =>
                void navigator.clipboard.writeText(key).then(
                  () => setCopied(true),
                  () => report(new Error("Could not copy. Select the key and copy it by hand.")),
                )
              }
            >
              {copied ? "Copied" : "Copy"}
            </Button>
            <Button tone="ghost" onClick={() => setKey(null)}>
              Close
            </Button>
          </div>
        </Dialog>
      )}
    </Panel>
  );
}
