import { type Schemas, unwrap } from "@sunny-os/api";
import { Button, Empty, Panel, Skeleton, Tag } from "@sunny-os/ui";
import { Markdown } from "@sunny-os/ui/markdown";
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
  const data = mail.data;
  return (
    <div className="page narrow">
      <header className="page-head">
        <h1>Mail</h1>
        {data?.configured && (
          <Button
            onClick={async () => {
              try {
                await unwrap(api.POST("/api/mail/check"));
                setTimeout(mail.reload, 1500);
              } catch (error) {
                report(error);
              }
            }}
          >
            Check now
          </Button>
        )}
      </header>
      <Panel title="Summaries of outside messages">
        {!data ? (
          <Skeleton lines={5} />
        ) : data.messages.length ? (
          <ul className="list loose">
            {data.messages.map((message) => (
              <li key={message.id}>
                <div className="stack grow">
                  <div className="row wrap">
                    <strong className="grow">{message.subject || "(no subject)"}</strong>
                    {(message.suspicion ?? 0) >= SUSPICIOUS && <Tag tone="alert">suspicious</Tag>}
                    {message.failed_checks.length > 0 && (
                      <Tag tone="alert">failed {message.failed_checks.join(", ")}</Tag>
                    )}
                    {message.category && <Tag>{message.category}</Tag>}
                  </div>
                  <span className="mono faint">
                    {message.sender_name} {message.sender_address}
                  </span>
                  {message.summary ? (
                    <Markdown text={message.summary} onLink={confirmLink} />
                  ) : (
                    <span>Not read: the reader's reply was rejected.</span>
                  )}
                  {message.attachments.length > 0 && (
                    <span className="faint">Attached: {message.attachments.join(", ")}</span>
                  )}
                </div>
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
    </div>
  );
}
