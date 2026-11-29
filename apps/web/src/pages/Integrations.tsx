/** What is connected, when it was last checked and when its key runs out. */
import { type Capability, unwrap } from "@sunny-os/api";
import {
  ago,
  Button,
  clockTime,
  Empty,
  Panel,
  Skeleton,
  shortDate,
  Tag,
  type Tone,
} from "@sunny-os/ui";
import { useState } from "react";
import { api, report, useScope } from "../lib/core";
import { useResource } from "../lib/hooks";
import { expiryText } from "./expiry";

/** Days before expiry at which a key is pointed out. */
const SOON = 14;

const STATES: Record<Capability["status"], { label: string; tone: Tone }> = {
  connected: { label: "connected", tone: "sunny" },
  failing: { label: "failing", tone: "alert" },
  not_configured: { label: "not configured", tone: "neutral" },
  unchecked: { label: "not checked", tone: "action" },
};

const stamp = (value: string) => `${shortDate(value)} ${clockTime(value)}`;

export default function Integrations({ onChecked }: { onChecked: () => void }) {
  const admin = useScope("admin");
  const list = useResource(() => unwrap(api.GET("/api/capabilities")), "capabilities");
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    try {
      list.set(await unwrap(api.POST("/api/capabilities/check")));
      onChecked();
    } catch (error) {
      report(error);
    } finally {
      setChecking(false);
    }
  };
  return (
    <Panel
      title="Integrations"
      className="span-all"
      actions={
        admin && (
          <Button onClick={() => void check()} disabled={checking}>
            {checking ? "Checking" : "Check now"}
          </Button>
        )
      }
    >
      {list.error && <Empty>{list.error}</Empty>}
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
                      <Tag tone={STATES[item.status].tone}>{STATES[item.status].label}</Tag>
                      {item.fixture && <Tag tone="action">fixture</Tag>}
                    </span>
                  </td>
                  <td className="mono">
                    {item.last_checked ? (
                      <span title={stamp(item.last_checked)}>{ago(item.last_checked)}</span>
                    ) : (
                      <span className="faint">never</span>
                    )}
                    {item.status === "failing" && (
                      <div className="faint">
                        {item.last_ok ? `last worked ${stamp(item.last_ok)}` : "has not worked"}
                      </div>
                    )}
                  </td>
                  <td className="mono">
                    {item.key_expires && item.expires_in_days != null ? (
                      <span
                        className={item.expires_in_days <= SOON ? "tone-alert tinted" : undefined}
                      >
                        {item.key_expires} · {expiryText(item.expires_in_days)}
                      </span>
                    ) : (
                      <span className="faint">unknown</span>
                    )}
                  </td>
                  <td>
                    {item.detail}
                    {item.status !== "connected" && (
                      <div className="mono faint">{item.settings?.join(" ")}</div>
                    )}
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
