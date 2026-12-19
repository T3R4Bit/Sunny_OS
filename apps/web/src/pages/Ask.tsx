/** Questions about Sunny OS. What is not connected is said plainly; answers come from its docs. */
import { type Schemas, unwrap } from "@sunny-os/api";
import { Button, Empty, type Health, Panel, Skeleton, Status, Tag } from "@sunny-os/ui";
import { Markdown } from "@sunny-os/ui/markdown";
import { useCallback, useEffect, useState } from "react";
import { Listen } from "../components/Listen";
import { api, confirmLink, report, store, useApp, useScope } from "../lib/core";
import { navigate } from "../lib/router";
import { useVoiceInfo } from "../lib/speech";
import { handOver } from "../workspace/conversation";

type Answer = Schemas["AskAnswer"];
type State = Schemas["Connection"]["state"];

const STATES: Record<State, { label: string; tone: Health }> = {
  connected: { label: "connected", tone: "ok" },
  failing: { label: "failing", tone: "danger" },
  not_configured: { label: "not connected", tone: "off" },
  not_built: { label: "not built", tone: "off" },
  unchecked: { label: "not checked", tone: "warning" },
};

/** The docs end here, but Sunny can look further: it has tools, the workspace and the web. */
function HandOver({ question }: { question: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="row wrap">
      <Button
        tone="primary"
        busy={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const body = { profile: "default", request_id: crypto.randomUUID() };
            const chat = await unwrap(api.POST("/api/sessions", { body }));
            // Sent once the chat is open and listening, so the start of the reply is not missed.
            handOver(chat.id, question, []);
            navigate(`/chats/${encodeURIComponent(chat.id)}?profile=default`);
          } catch (error) {
            report(error);
            setBusy(false);
          }
        }}
      >
        Let Sunny work it out
      </Button>
      <span className="caption">
        Opens a chat, where Sunny can look things up and ask you back.
      </span>
    </div>
  );
}

function Result({
  id,
  question,
  answer,
  speaks,
}: {
  id: string;
  question: string;
  answer: Answer;
  speaks: boolean;
}) {
  return (
    <Panel
      title={question}
      actions={
        <>
          {!answer.covered && <Tag>not covered</Tag>}
          {answer.by === "model" && <Tag tone="warning">written by a model</Tag>}
          {answer.fixture && <Tag tone="warning">fixture</Tag>}
          {speaks && (
            <Listen id={`ask:${id}`} text={answer.answer} label="Read this answer aloud" />
          )}
        </>
      }
    >
      <div className="stack">
        {answer.connections && answer.connections.length > 0 && (
          <div className="row wrap">
            {answer.connections.map((item) => (
              <span key={item.id} className="row">
                {item.name}
                <Status tone={STATES[item.state].tone}>{STATES[item.state].label}</Status>
              </span>
            ))}
          </div>
        )}
        {answer.note && <p className="caption">{answer.note}</p>}
        <Markdown text={answer.answer} onLink={confirmLink} />
        {!answer.covered && <HandOver question={question} />}
        {answer.sources && answer.sources.length > 0 && (
          // Open when the passages are the answer.
          <details open={answer.by === "docs"}>
            <summary className="label">From the docs</summary>
            <ul className="list loose">
              {answer.sources.map((source) => (
                <li key={`${source.title}:${source.excerpt}`} className="stack">
                  <span className="caption">{source.title}</span>
                  <Markdown text={source.excerpt} onLink={confirmLink} />
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </Panel>
  );
}

export default function Ask() {
  const allowed = useScope("chat");
  const { speaks } = useVoiceInfo();
  const pending = useApp((s) => s.question);
  const [text, setText] = useState("");
  const [asking, setAsking] = useState(false);
  const [answers, setAnswers] = useState<{ id: string; question: string; answer: Answer }[]>([]);

  const ask = useCallback(async (question: string) => {
    setAsking(true);
    try {
      const answer = await unwrap(api.POST("/api/ask", { body: { question } }));
      setAnswers((all) => [{ id: crypto.randomUUID(), question, answer }, ...all].slice(0, 10));
      setText("");
    } catch (error) {
      report(error);
    } finally {
      setAsking(false);
    }
  }, []);

  // A question handed over by the command palette is asked straight away.
  useEffect(() => {
    if (!pending) return;
    store.set({ question: null });
    setText(pending);
    void ask(pending);
  }, [pending, ask]);

  return (
    <div className="page narrow">
      <header className="page-head">
        <h1>Ask</h1>
      </header>
      {!allowed ? (
        <Panel>
          <Empty>This device cannot ask questions: it lacks the chat scope.</Empty>
        </Panel>
      ) : (
        <Panel>
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              if (text.trim() && !asking) void ask(text.trim());
            }}
          >
            <label className="field">
              Question about Sunny OS
              <input
                type="text"
                value={text}
                maxLength={500}
                placeholder="How do I connect the calendar?"
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            <div className="row wrap">
              <Button type="submit" tone="primary" busy={asking} disabled={!text.trim()}>
                Ask
              </Button>
              <span className="caption">
                Answers come from Sunny OS's own docs. Your data is not read.
              </span>
            </div>
          </form>
        </Panel>
      )}
      {asking && (
        <Panel>
          <Skeleton lines={4} />
        </Panel>
      )}
      {answers.map((item) => (
        <Result key={item.id} speaks={speaks} {...item} />
      ))}
      {allowed && !asking && answers.length === 0 && <Empty>Nothing asked yet.</Empty>}
    </div>
  );
}
