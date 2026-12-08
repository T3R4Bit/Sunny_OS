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
  clockTime,
  Dialog,
  Empty,
  Panel,
  Skeleton,
  shortDate,
  Tag,
} from "@sunny-os/ui";
import { Markdown } from "@sunny-os/ui/markdown";
import { useState } from "react";
import { api, confirmLink, report, signedOut, useApp, useScope } from "../lib/core";
import { useResource } from "../lib/hooks";
import { clearDesktopCredentials, isDesktop } from "../lib/platform";
import AppUpdate from "./AppUpdate";
import { HermesNotes } from "./HermesNotes";
import Integrations from "./Integrations";
import { DefaultModel } from "./ModelPicker";
import Notifications from "./Notifications";
import { PiUpdateControls } from "./PiUpdate";
import QueuePanel from "./QueuePanel";
import { WeeklyCheck } from "./WeeklyCheck";

type Preset = Schemas["DeviceCreate"]["preset"];
type StateName = Schemas["Correction"]["state"];

export default function Settings() {
  const admin = useScope("admin");
  const chat = useScope("chat");
  const info = useResource<SettingsInfo>(() => unwrap(api.GET("/api/settings")), "settings");
  return (
    <div className="page">
      <header className="page-head">
        <h1>Settings</h1>
        <Button
          onClick={async () => {
            try {
              await unwrap(api.POST("/api/auth/logout"));
              if (isDesktop) await clearDesktopCredentials();
              await signedOut();
            } catch (error) {
              report(error);
            }
          }}
        >
          Sign out
        </Button>
      </header>
      <div className="columns">
        <Integrations />
        <QueuePanel />
        {admin && (
          <Panel title="Pi screen">
            <PiUpdateControls />
          </Panel>
        )}
        <Notifications />
        {isDesktop && <AppUpdate />}
        {admin && <DefaultModel />}
        {admin && <HermesNotes />}
        <Panel title="This installation" className="span-all">
          {info.data ? (
            <dl className="facts mono">
              <dt>version</dt>
              <dd>{info.data.version}</dd>
              <dt>Hermes tag</dt>
              <dd>{info.data.hermes_tag}</dd>
              <dt>timezone</dt>
              <dd>{info.data.timezone}</dd>
              <dt>vault</dt>
              <dd>{info.data.vault_dir}</dd>
              <dt>day budget</dt>
              <dd>${info.data.day_budget_usd.toFixed(2)}</dd>
              <dt>night budget</dt>
              <dd>${info.data.night_budget_usd.toFixed(2)}</dd>
            </dl>
          ) : (
            <Skeleton lines={6} />
          )}
        </Panel>
        <SleepPanel
          editable={chat}
          admin={admin}
          alarm={info.data?.wake_alarm ?? ""}
          onAlarm={info.set}
        />
        <NightPanel writable={chat} />
        {admin && <WeeklyCheck />}
        {admin && <Devices />}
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
  const saveAlarm = (value: string) =>
    unwrap(api.PATCH("/api/settings", { body: { wake_alarm: value } }))
      .then(onAlarm)
      .catch(report);
  return (
    <Panel
      title="Sleep"
      className="span-all"
      actions={
        log.data && (
          <span className="mono faint">
            usual {clockTime(`1970-01-01T${log.data.bedtime}`)}–
            {clockTime(`1970-01-01T${log.data.wake_time}`)} · learned from{" "}
            {log.data.learned_from_nights} nights
          </span>
        )
      }
    >
      <label className="row">
        <span>Wake alarm</span>
        <input
          type="time"
          key={alarm}
          defaultValue={alarm}
          disabled={!admin}
          onBlur={(e) => e.target.value !== alarm && void saveAlarm(e.target.value)}
        />
        <span className="mono faint">The morning debrief is prepared 10 minutes before.</span>
      </label>
      {log.data?.transitions.length === 0 && <Empty>No transitions recorded.</Empty>}
      {!!log.data?.transitions.length && (
        <div className="table-scroll log">
          <table className="data">
            <thead>
              <tr>
                <th>When</th>
                <th>Change</th>
                <th>Score</th>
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
                  <td className="mono">{t.score.toFixed(2)}</td>
                  <td>
                    {t.reason}
                    <div className="mono faint">{t.signals.join(" · ")}</div>
                  </td>
                  <td className="mono">
                    {t.corrected_state && t.corrected_ts ? (
                      <span className="tone-action tinted">
                        {t.corrected_state} {clockTime(t.corrected_ts)} {t.note}
                      </span>
                    ) : (
                      editable && (
                        <Button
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
              }
            }}
          >
            <label className="stack">
              What actually happened
              <select value={state} onChange={(e) => setState(e.target.value as StateName)}>
                <option value="sleeping">sleeping</option>
                <option value="awake">awake</option>
                <option value="waking">waking</option>
                <option value="cant_sleep">can't sleep</option>
              </select>
            </label>
            <label className="stack">
              At
              <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
            </label>
            <label className="stack">
              Note
              <input type="text" value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <div className="row">
              <Button type="submit" tone="action">
                Save correction
              </Button>
              <Button onClick={() => setEditing(null)}>Cancel</Button>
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
  return (
    <Panel title="Night jobs" className="span-all">
      <div className="split">
        <div>
          <h3 className="label">Recent runs</h3>
          {night.data?.runs.length ? (
            <ul className="list">
              {night.data.runs.slice(0, 12).map((r) => (
                <li key={r.id} className="mono">
                  <span className="faint">{shortDate(r.night)}</span>
                  <span className="grow">{r.job}</span>
                  <span className="faint">${r.spend_usd.toFixed(4)}</span>
                  <Tag tone={r.status === "ok" ? "sunny" : "alert"}>{r.status}</Tag>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No night jobs recorded.</Empty>
          )}
        </div>
        <div className="stack">
          <h3 className="label">Research queue</h3>
          {writable && (
            <form
              className="stack"
              onSubmit={async (event) => {
                event.preventDefault();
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
                }
              }}
            >
              <input
                type="text"
                aria-label="Research topic"
                placeholder="Topic"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
              />
              <input
                type="text"
                aria-label="Source addresses"
                placeholder="Links (optional; searched if left empty)"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
              <Button type="submit" disabled={topic.trim().length < 3}>
                Queue for tonight
              </Button>
            </form>
          )}
          <ul className="list">
            {night.data?.research.slice(0, 8).map((r) => (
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
                <Tag>{r.status}</Tag>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Panel>
  );
}

function Devices() {
  const devices = useResource<DeviceRow[]>(() => unwrap(api.GET("/api/devices")), "devices");
  const mine = useApp((s) => s.session?.device_id);
  const [name, setName] = useState("");
  const [preset, setPreset] = useState<Preset>("phone");
  const [key, setKey] = useState<string | null>(null);
  const live = devices.data?.filter((d) => !d.revoked_at) ?? [];
  return (
    <Panel title="Sign-ins and keys" className="span-all">
      <form
        className="row wrap"
        onSubmit={async (event) => {
          event.preventDefault();
          try {
            const made = await unwrap(api.POST("/api/devices", { body: { name, preset } }));
            setKey(made.token);
            setName("");
            devices.reload();
          } catch (error) {
            report(error);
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
        </select>
        <Button type="submit" tone="action" disabled={!name.trim()}>
          Create key
        </Button>
      </form>
      {devices.error && <Empty>{devices.error}</Empty>}
      <div className="table-scroll log">
        <table className="data">
          <thead>
            <tr>
              <th>Name</th>
              <th>Access</th>
              <th>Last seen</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {live.map((d) => (
              <tr key={d.id}>
                <td>
                  <span className="row wrap">
                    {d.name}
                    {d.id === mine && <Tag>this one</Tag>}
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
                <td className="mono">
                  {ago(d.last_seen)}
                  {d.last_ip && <div className="faint">{d.last_ip}</div>}
                </td>
                <td>
                  <Button
                    tone="alert"
                    onClick={async () => {
                      try {
                        await unwrap(
                          api.DELETE("/api/devices/{device_id}", {
                            params: { path: { device_id: d.id } },
                          }),
                        );
                        devices.reload();
                      } catch (error) {
                        report(error);
                      }
                    }}
                  >
                    {d.kind === "session" ? "Sign out" : "Revoke"}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {key && (
        <Dialog title="Key, shown once" onClose={() => setKey(null)}>
          <code className="mono token">{key}</code>
          <div className="row">
            <Button tone="action" onClick={() => void navigator.clipboard.writeText(key)}>
              Copy
            </Button>
            <Button onClick={() => setKey(null)}>Close</Button>
          </div>
        </Dialog>
      )}
    </Panel>
  );
}
