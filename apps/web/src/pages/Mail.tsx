import { type Schemas, unwrap } from "@sunny-os/api";
import { Button, Empty, ErrorState, Panel, Skeleton, Tag } from "@sunny-os/ui";
import { Markdown } from "@sunny-os/ui/markdown";
import { useState } from "react";
import { api, confirmLink, report } from "../lib/core";
import { useResource } from "../lib/hooks";

/** From this score up a message is marked. A low score unlocks nothing. */
const SUSPICIOUS = 60;

/**
 * Everything shown here was written by outsiders, or shaped by what they wrote. Header facts are
 * plain text; the model's summary goes through ``Markdown``, like all agent output.
 */
export default function Mail() {
  const mail = useResource<Schemas["MailData"]>(() => unwrap(api.GET("/api/mail")), "mail");
  const [checking, setChecking] = useState(false);
  const data = mail.data;
  return (
    <div className="page narrow">
      <header className="page-head">
        <h1>Mail</h1>
        {data?.configured && (
          <Button
            busy={checking}
            onClick={async () => {
              setChecking(true);
              try {
                await unwrap(api.POST("/api/mail/check"));
                setTimeout(() => {
                  mail.reload();
                  setChecking(false);
                }, 1500);
              } catch (error) {
                report(error);
                setChecking(false);
              }
            }}
          >
            Check now
          </Button>
        )}
      </header>
      {mail.error && !data && (
        <ErrorState title="Could not load mail." onRetry={mail.reload}>
          {mail.error}
        </ErrorState>
      )}
      {(data || !mail.error) && (
        <Panel title="Summaries of outside messages">
          {!data ? (
            <Skeleton lines={5} />
          ) : data.messages.length ? (
            <ul className="list rows">
              {data.messages.map((message) => (
                <li key={message.id} className="stack tight">
                  <div className="row wrap">
                    <span className="grow strong">{message.subject || "(no subject)"}</span>
                    {(message.suspicion ?? 0) >= SUSPICIOUS && <Tag tone="danger">suspicious</Tag>}
                    {message.failed_checks.length > 0 && (
                      <Tag tone="danger">failed {message.failed_checks.join(", ")}</Tag>
                    )}
                    {message.category && <Tag>{message.category}</Tag>}
                  </div>
                  <span className="caption">
                    {message.sender_name} <span className="mono">{message.sender_address}</span>
                  </span>
                  {message.summary ? (
                    <Markdown text={message.summary} onLink={confirmLink} />
                  ) : (
                    <span className="dim">Not read: the reader's reply was rejected.</span>
                  )}
                  {message.attachments.length > 0 && (
                    <span className="caption">Attached: {message.attachments.join(", ")}</span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <Empty>
              {data.configured
                ? "No messages read yet."
                : "Not connected. Reading a real mailbox is not built yet."}
            </Empty>
          )}
        </Panel>
      )}
    </div>
  );
}
