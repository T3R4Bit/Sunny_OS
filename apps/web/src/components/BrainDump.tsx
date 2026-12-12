import { type Dump, unwrap } from "@sunny-os/api";
import { Button, Panel, shortDate, Tag, weekday } from "@sunny-os/ui";
import { useState } from "react";
import { api, report } from "../lib/core";
import { Link } from "../lib/router";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Free text in, to-dos and notes out. Nothing is saved until it is chosen. */
export function BrainDump({
  writable,
  onSaved,
  title = "Brain dump",
}: {
  writable: boolean;
  onSaved?: () => void;
  title?: string;
}) {
  const [text, setText] = useState("");
  const [dump, setDump] = useState<Dump | null>(null);
  const [answers, setAnswers] = useState<string[]>([]);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<Dump>) => {
    setBusy(true);
    try {
      const next = await work();
      setDump(next);
      return next;
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  };
  const clear = () => {
    setDump(null);
    setAnswers([]);
    setExcluded(new Set());
  };
  const reset = () => {
    clear();
    setText("");
  };
  const path = (d: Dump) => ({ path: { dump_id: d.id } });
  /** Back to the writing box with the text still there. */
  const rewrite = async (d: Dump) => {
    if (await run(() => unwrap(api.POST("/api/dump/{dump_id}/discard", { params: path(d) })))) {
      clear();
    }
  };
  const included = (id: string) => !excluded.has(id);
  const toggle = (id: string) =>
    setExcluded((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const tasks = dump?.tasks ?? [];
  const facts = dump?.facts ?? [];
  const taskIds = tasks.map((t) => t.id).filter(included);
  const factIds = facts.map((f) => f.id).filter(included);
  const chosen = taskIds.length + factIds.length;

  return (
    <Panel title={title}>
      {!dump && (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => unwrap(api.POST("/api/dump", { body: { text } })));
          }}
        >
          <p className="dim">
            Type everything on your mind, in any order. Sunny picks out your to-dos and the things
            worth remembering, then you choose what to save.
          </p>
          <textarea
            aria-label="Brain dump"
            placeholder="Renew the parking permit by Friday, call the dentist, I focus better in the mornings…"
            rows={6}
            spellCheck
            lang="en-US"
            autoCapitalize="sentences"
            value={text}
            disabled={!writable || busy}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="row spread wrap">
            <span className="caption">Nothing is saved until you say so.</span>
            <Button type="submit" tone="primary" busy={busy} disabled={!writable || !text.trim()}>
              Find my to-dos
            </Button>
          </div>
        </form>
      )}
      {dump?.state === "questions" && (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() =>
              unwrap(
                api.POST("/api/dump/{dump_id}/answers", {
                  params: path(dump),
                  body: { answers: (dump.questions ?? []).map((_, i) => answers[i] ?? "") },
                }),
              ),
            );
          }}
        >
          <h3 className="label">Before I sort it</h3>
          {dump.questions?.map((question, i) => (
            <label key={question} className="field">
              <span>{question}</span>
              <input
                type="text"
                spellCheck
                value={answers[i] ?? ""}
                onChange={(e) => {
                  const next = [...answers];
                  next[i] = e.target.value;
                  setAnswers(next);
                }}
              />
            </label>
          ))}
          <span className="caption">Leave an answer empty to skip it.</span>
          <div className="actions">
            <Button type="submit" tone="primary" busy={busy}>
              Continue
            </Button>
            <Button tone="ghost" disabled={busy} onClick={() => void rewrite(dump)}>
              Back to my text
            </Button>
          </div>
        </form>
      )}
      {dump?.state === "proposal" && (
        <div className="stack">
          {tasks.length + facts.length === 0 ? (
            <p>I found nothing to save in that. Try saying what needs doing, and by when.</p>
          ) : (
            <p className="dim">Untick anything you do not want saved.</p>
          )}
          {tasks.length > 0 && (
            <div className="group">
              <h3 className="label">To-dos</h3>
              {tasks.map((task) => (
                <label key={task.id} className="check">
                  <input
                    type="checkbox"
                    checked={included(task.id)}
                    onChange={() => toggle(task.id)}
                  />
                  <span>
                    {task.title}
                    {task.due && (
                      <span className="caption">
                        {" "}
                        due {weekday(task.due)} {shortDate(task.due)}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          )}
          {facts.length > 0 && (
            <div className="group">
              <h3 className="label">Remember about you</h3>
              {facts.map((fact) => (
                <label key={fact.id} className="check">
                  <input
                    type="checkbox"
                    checked={included(fact.id)}
                    onChange={() => toggle(fact.id)}
                  />
                  <span>
                    {fact.text} <Tag>{fact.kind}</Tag>
                  </span>
                </label>
              ))}
            </div>
          )}
          <div className="actions">
            {chosen > 0 && (
              <Button
                tone="primary"
                busy={busy}
                onClick={async () => {
                  const saved = await run(() =>
                    unwrap(
                      api.POST("/api/dump/{dump_id}/confirm", {
                        params: path(dump),
                        body: { fact_ids: factIds, task_ids: taskIds },
                      }),
                    ),
                  );
                  if (saved) onSaved?.();
                }}
              >
                Save {chosen} selected
              </Button>
            )}
            <Button tone="ghost" disabled={busy} onClick={() => void rewrite(dump)}>
              Back to my text
            </Button>
          </div>
        </div>
      )}
      {dump?.state === "filed" && (
        <div className="row spread wrap" role="status">
          <span>
            Saved {count(tasks.length, "to-do")} and {count(facts.length, "note")}.
          </span>
          <div className="row">
            <Link to="/todos" className="link">
              See to-dos
            </Link>
            <Button onClick={reset}>Write another</Button>
          </div>
        </div>
      )}
    </Panel>
  );
}
