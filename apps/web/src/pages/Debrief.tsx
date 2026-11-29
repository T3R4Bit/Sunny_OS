import {
  type Card,
  type CheckinData,
  type Debrief as DebriefData,
  type DebriefLine,
  type Dump,
  unwrap,
} from "@sunny-os/api";
import {
  Button,
  clockTime,
  Empty,
  Panel,
  Segmented,
  Skeleton,
  shortDate,
  Tag,
  weekday,
} from "@sunny-os/ui";
import { Markdown } from "@sunny-os/ui/markdown";
import { useState } from "react";
import { api, confirmLink, report, toggleTask, useApp } from "../lib/core";
import { useResource } from "../lib/hooks";
import { navigate, useLocation } from "../lib/router";

type Mode = "morning" | "night";

export default function Debrief() {
  const { query } = useLocation();
  const index = useResource(() => unwrap(api.GET("/api/debrief/index")), "index");
  const mode = (query.get("mode") as Mode | null) ?? index.data?.default_mode ?? null;
  const day = query.get("day");

  if (index.error) return <Empty>Debrief unavailable. {index.error}</Empty>;
  if (!index.data || !mode) {
    return (
      <Panel>
        <Skeleton lines={8} />
      </Panel>
    );
  }
  const today = index.data.today;
  const days = [...new Set([today, ...index.data.days])];
  const go = (nextMode: Mode, nextDay: string | null) => {
    const params = new URLSearchParams({ mode: nextMode });
    if (nextDay && nextDay !== today) params.set("day", nextDay);
    navigate(`/debrief?${params}`, true);
  };

  return (
    <div className="page narrow">
      <header className="page-head">
        <h1>Debrief</h1>
        <div className="row">
          <Segmented<Mode>
            label="Debrief mode"
            value={mode}
            options={[
              { value: "morning", label: "Morning" },
              { value: "night", label: "Night" },
            ]}
            onChange={(next) => go(next, day)}
          />
          <select
            aria-label="Debrief date"
            value={day ?? today}
            onChange={(e) => go(mode, e.target.value)}
          >
            {days.map((d) => (
              <option key={d} value={d}>
                {d === today ? `Today, ${weekday(d)} ${shortDate(d)}` : `${weekday(d)} ${d}`}
              </option>
            ))}
          </select>
        </div>
      </header>
      <Body key={`${mode}:${day ?? today}`} mode={mode} day={day ?? today} today={today} />
    </div>
  );
}

function Body({ mode, day, today }: { mode: Mode; day: string; today: string }) {
  const debrief = useResource<DebriefData>(
    () => unwrap(api.GET("/api/debrief", { params: { query: { mode, day } } })),
    `${mode}:${day}`,
  );
  const writable = useApp((s) => s.session?.scopes?.includes("chat") ?? false) && day === today;
  const [running, setRunning] = useState(false);

  const act = async (card: Card, action: "approve" | "dismiss" | "revert") => {
    const apply = (next: Card) =>
      debrief.set((d) =>
        d
          ? {
              ...d,
              sections: d.sections.map((s) => ({
                ...s,
                lines: s.lines.map((l) => (l.card?.id === next.id ? { ...l, card: next } : l)),
              })),
            }
          : d,
      );
    const status = action === "approve" ? "approved" : action === "dismiss" ? "dismissed" : "open";
    apply({ ...card, status, actions: status === "open" ? ["approve", "dismiss"] : ["revert"] });
    try {
      apply(
        await unwrap(
          api.POST("/api/debrief/cards/{card_id}/action", {
            params: { path: { card_id: card.id } },
            body: { action },
          }),
        ),
      );
    } catch (error) {
      apply(card);
      report(error);
    }
  };

  const runNight = async () => {
    setRunning(true);
    try {
      debrief.set(await unwrap(api.POST("/api/night/run")));
    } catch (error) {
      report(error);
    } finally {
      setRunning(false);
    }
  };

  if (debrief.error) {
    return (
      <Panel>
        <Empty>{debrief.error}</Empty>
      </Panel>
    );
  }
  if (!debrief.data) {
    return (
      <Panel>
        <Skeleton lines={10} />
      </Panel>
    );
  }
  const data = debrief.data;
  return (
    <>
      <Panel
        title={mode === "morning" ? "Morning debrief" : "1 · Recap"}
        actions={
          <span className="mono faint">
            {data.day} · {clockTime(data.generated_at)}
            {data.reused ? " · prepared" : ""}
          </span>
        }
      >
        <dl className="debrief">
          {data.sections.map((section) => (
            <div key={section.id} className="debrief-section">
              <dt className="label">{section.label}</dt>
              <dd>
                {section.lines.map((line, i) => (
                  <Line
                    key={line.card?.id ?? `${section.id}${i}`}
                    line={line}
                    writable={writable}
                    running={running}
                    onAction={act}
                    onRun={runNight}
                    onTask={async (id) => {
                      await toggleTask(id);
                      debrief.reload();
                    }}
                  />
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </Panel>
      {mode === "night" && day === today && (
        <>
          <Checkin writable={writable} />
          <BrainDump writable={writable} onFiled={debrief.reload} />
        </>
      )}
    </>
  );
}

function Line({
  line,
  writable,
  running,
  onAction,
  onRun,
  onTask,
}: {
  line: DebriefLine;
  writable: boolean;
  running: boolean;
  onAction: (card: Card, action: "approve" | "dismiss" | "revert") => void;
  onRun: () => void;
  onTask: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const card = line.card;
  if (!card) {
    if (line.task_id) {
      const done = line.text?.startsWith("[x]") ?? false;
      return (
        <label className="check mono">
          <input
            type="checkbox"
            checked={done}
            disabled={!writable}
            onChange={() => onTask(line.task_id!)}
          />
          <span>{line.text?.replace(/^\[.\] /, "")}</span>
        </label>
      );
    }
    return <div className="mono">{line.text}</div>;
  }
  return (
    <div className="card" data-status={card.status}>
      <div className="grow">
        <div className="mono">{card.title}</div>
        {card.detail && card.kind !== "report" && <div className="dim mono">{card.detail}</div>}
        {open && <Markdown text={card.detail ?? ""} onLink={confirmLink} />}
      </div>
      <div className="row">
        {card.status && card.status !== "open" && (
          <Tag tone={card.status === "approved" ? "sunny" : "neutral"}>{card.status}</Tag>
        )}
        {card.actions?.map((action) => {
          if (action === "report") {
            return (
              <Button key={action} active={open} onClick={() => setOpen(!open)}>
                Report
              </Button>
            );
          }
          if (!writable) return null;
          if (action === "run") {
            return (
              <Button key={action} tone="action" disabled={running} onClick={onRun}>
                {running ? "Running" : "Run night jobs now"}
              </Button>
            );
          }
          return (
            <Button
              key={action}
              tone={action === "approve" ? "action" : "default"}
              onClick={() => onAction(card, action)}
            >
              {action[0]!.toUpperCase() + action.slice(1)}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

function Checkin({ writable }: { writable: boolean }) {
  const checkin = useResource<CheckinData>(() => unwrap(api.GET("/api/checkin")), "checkin");
  const answer = async (id: string, value: string, current: string | null | undefined) => {
    const before = checkin.data;
    const next = current === value ? null : value;
    checkin.set((d) =>
      d
        ? {
            ...d,
            questions: d.questions.map((q) => (q.id === id ? { ...q, answer: next } : q)),
          }
        : d,
    );
    try {
      const params = { path: { question_id: id } };
      checkin.set(
        await unwrap(
          next === null
            ? api.DELETE("/api/checkin/{question_id}", { params })
            : api.PUT("/api/checkin/{question_id}", { params, body: { value: next } }),
        ),
      );
    } catch (error) {
      checkin.set(before);
      report(error);
    }
  };
  return (
    <Panel
      title="2 · Check-in"
      actions={<span className="mono faint">logging day {checkin.data?.day}</span>}
    >
      {checkin.data ? (
        <div className="stack">
          {checkin.data.questions.map((q) => (
            <fieldset key={q.id} className="question">
              <legend>{q.prompt}</legend>
              <div className="row wrap">
                {q.options.map((option) => (
                  <Button
                    key={option}
                    disabled={!writable}
                    active={q.answer === option}
                    onClick={() => void answer(q.id, option, q.answer)}
                  >
                    {option}
                  </Button>
                ))}
                {!q.answer && <span className="mono faint">unanswered</span>}
              </div>
            </fieldset>
          ))}
        </div>
      ) : (
        <Skeleton />
      )}
    </Panel>
  );
}

function BrainDump({ writable, onFiled }: { writable: boolean; onFiled: () => void }) {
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
  const reset = () => {
    setDump(null);
    setText("");
    setAnswers([]);
    setExcluded(new Set());
  };
  const included = (id: string) => !excluded.has(id);
  const toggle = (id: string) =>
    setExcluded((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const path = (d: Dump) => ({ path: { dump_id: d.id } });

  return (
    <Panel title="3 · Brain dump">
      {!dump && (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => unwrap(api.POST("/api/dump", { body: { text } })));
          }}
        >
          <textarea
            aria-label="Brain dump"
            rows={5}
            value={text}
            disabled={!writable || busy}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="row spread">
            <span className="mono faint">Nothing is filed until it is confirmed.</span>
            <Button type="submit" tone="action" disabled={!writable || busy || !text.trim()}>
              {busy ? "Reading" : "Read it back"}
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
          <p className="dim">{dump.summary}</p>
          {dump.questions?.map((question, i) => (
            <label key={question} className="stack">
              <span>{question}</span>
              <input
                type="text"
                value={answers[i] ?? ""}
                onChange={(e) => {
                  const next = [...answers];
                  next[i] = e.target.value;
                  setAnswers(next);
                }}
              />
            </label>
          ))}
          <div className="row">
            <Button type="submit" tone="action" disabled={busy}>
              Continue
            </Button>
            <Button onClick={reset}>Discard</Button>
          </div>
        </form>
      )}
      {dump?.state === "proposal" && (
        <div className="stack">
          <p className="dim">{dump.summary}</p>
          <div className="split">
            <div>
              <h3 className="label">Facts</h3>
              {dump.facts?.length ? (
                dump.facts.map((fact) => (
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
                ))
              ) : (
                <Empty>No facts proposed.</Empty>
              )}
            </div>
            <div>
              <h3 className="label">Tasks</h3>
              {dump.tasks?.length ? (
                dump.tasks.map((task) => (
                  <label key={task.id} className="check">
                    <input
                      type="checkbox"
                      checked={included(task.id)}
                      onChange={() => toggle(task.id)}
                    />
                    <span>
                      {task.title}
                      {task.due && <span className="mono faint"> due {weekday(task.due)}</span>}
                    </span>
                  </label>
                ))
              ) : (
                <Empty>No tasks proposed.</Empty>
              )}
            </div>
          </div>
          <div className="row">
            <Button
              tone="action"
              disabled={busy}
              onClick={async () => {
                const filed = await run(() =>
                  unwrap(
                    api.POST("/api/dump/{dump_id}/confirm", {
                      params: path(dump),
                      body: {
                        fact_ids: (dump.facts ?? []).map((f) => f.id).filter(included),
                        task_ids: (dump.tasks ?? []).map((t) => t.id).filter(included),
                      },
                    }),
                  ),
                );
                if (filed) onFiled();
              }}
            >
              File selected
            </Button>
            <Button
              disabled={busy}
              onClick={async () => {
                await run(() =>
                  unwrap(api.POST("/api/dump/{dump_id}/discard", { params: path(dump) })),
                );
                reset();
              }}
            >
              Discard
            </Button>
          </div>
        </div>
      )}
      {dump?.state === "filed" && (
        <div className="row spread">
          <span className="mono">
            Filed {dump.facts?.length ?? 0} facts and {dump.tasks?.length ?? 0} tasks.
          </span>
          <Button onClick={reset}>New dump</Button>
        </div>
      )}
    </Panel>
  );
}
