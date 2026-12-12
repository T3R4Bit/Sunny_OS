/** What is connected, when it was last checked and when its key runs out. */
import { type Capability, unwrap } from "@sunny-os/api";
import {
  ago,
  Button,
  clockTime,
  ErrorState,
  type Health,
  Panel,
  Skeleton,
  Status,
  shortDate,
  Tag,
} from "@sunny-os/ui";
import { useState } from "react";
import { api, report, useScope } from "../lib/core";
import { useResource } from "../lib/hooks";
import { expiryText } from "./expiry";

/** Days before expiry at which a key is pointed out. */
const SOON = 14;

const STATES: Record<Capability["status"], { label: string; tone: Health }> = {
  connected: { label: "connected", tone: "ok" },
  failing: { label: "failing", tone: "danger" },
  not_configured: { label: "not configured", tone: "off" },
  unchecked: { label: "not checked", tone: "warning" },
};

const stamp = (value: string) => `${shortDate(value)} ${clockTime(value)}`;

export default function Integrations() {
  const admin = useScope("admin");
  const list = useResource(() => unwrap(api.GET("/api/capabilities")), "capabilities");
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    try {
      list.set(await unwrap(api.POST("/api/capabilities/check")));
    } catch (error) {
      report(error);
    } finally {
      setChecking(false);
    }
  };
  return (
    <Panel
      title="Integrations"
      actions={
        admin && (
          <Button size="sm" busy={checking} onClick={() => void check()}>
            Check now
          </Button>
        )
      }
    >
      {list.error && (
        <ErrorState title="Could not load integrations." onRetry={list.reload}>
          {list.error}
        </ErrorState>
      )}
      {!list.data && !list.error && <Skeleton lines={8} />}
      {list.data && (
        <div className="table-scroll">
          <table className="data">
            <thead>
              <tr>
                <th>Integration</th>
                <th>State</th>
                <th>Last checked</th>
                <th>Key expires</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((item) => (
                <tr key={item.id} data-capability={item.id}>
                  <td>{item.name}</td>
                  <td>
                    <span className="row">
                      <Status tone={STATES[item.status].tone}>{STATES[item.status].label}</Status>
                      {item.fixture && <Tag>fixture</Tag>}
                    </span>
                  </td>
                  <td className="mono">
                    {item.last_checked ? (
                      <span title={stamp(item.last_checked)}>{ago(item.last_checked)}</span>
                    ) : (
                      <span className="faint">never</span>
                    )}
                    {item.status === "failing" && (
                      <div className="caption">
                        {item.last_ok ? `last worked ${stamp(item.last_ok)}` : "has not worked"}
                      </div>
                    )}
                  </td>
                  <td className="mono">
                    {item.key_expires && item.expires_in_days != null ? (
                      <span
                        className={item.expires_in_days <= SOON ? "tone-danger tinted" : undefined}
                      >
                        {item.key_expires} · {expiryText(item.expires_in_days)}
                      </span>
                    ) : (
                      <span className="faint">unknown</span>
                    )}
                  </td>
                  <td>
                    {item.detail}
                    {item.status !== "connected" && item.settings?.length ? (
                      <div className="caption">
                        Set <span className="mono">{item.settings.join(" ")}</span>
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
