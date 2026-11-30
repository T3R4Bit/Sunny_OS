/** Questions about Sunny OS. What is not connected is said plainly; answers come from its docs. */
import { type Schemas, unwrap } from "@sunny-os/api";
import { Button, Empty, Panel, Skeleton, Tag, type Tone } from "@sunny-os/ui";
import { Markdown } from "@sunny-os/ui/markdown";
import { useCallback, useEffect, useState } from "react";
import { api, confirmLink, report, store, useApp, useScope } from "../lib/core";

type Answer = Schemas["AskAnswer"];
type State = Schemas["Connection"]["state"];

const STATES: Record<State, { label: string; tone: Tone }> = {
  connected: { label: "connected", tone: "sunny" },
  failing: { label: "failing", tone: "alert" },
  not_configured: { label: "not connected", tone: "neutral" },
  not_built: { label: "not built", tone: "neutral" },
  unchecked: { label: "not checked", tone: "action" },
};

function Result({ question, answer }: { question: string; answer: Answer }) {
  return (
    <Panel
      title={question}
      actions={
        <>
          {!answer.covered && <Tag>not covered</Tag>}
          {answer.by === "model" && <Tag tone="action">written by a model</Tag>}
          {answer.fixture && <Tag tone="action">fixture</Tag>}
        </>
      }
    >
      <div className="stack">
        {answer.connections && answer.connections.length > 0 && (
          <div className="row wrap">
            {answer.connections.map((item) => (
              <span key={item.id} className="row">
                {item.name}
                <Tag tone={STATES[item.state].tone}>{STATES[item.state].label}</Tag>
              </span>
            ))}
          </div>
        )}
        {answer.note && <p className="faint">{answer.note}</p>}
        <Markdown text={answer.answer} onLink={confirmLink} />
        {answer.sources && answer.sources.length > 0 && (
          // Open when the passages are the answer.
          <details open={answer.by === "docs"}>
            <summary className="label">From the docs</summary>
            <ul className="list loose">
              {answer.sources.map((source) => (
                <li key={`${source.title}:${source.excerpt}`} className="stack">
                  <span className="mono faint">{source.title}</span>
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
            <label className="stack">
              Question about Sunny OS
              <input
                type="text"
                value={text}
                maxLength={500}
                placeholder="How do I connect the calendar?"
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            <div className="row">
              <Button type="submit" tone="action" disabled={!text.trim() || asking}>
                {asking ? "Asking" : "Ask"}
              </Button>
              <span className="faint">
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
        <Result key={item.id} question={item.question} answer={item.answer} />
      ))}
      {allowed && !asking && answers.length === 0 && <Empty>Nothing asked yet.</Empty>}
    </div>
  );
}
