import {
  type Card,
  type CheckinData,
  type Debrief as DebriefData,
  type DebriefLine,
  unwrap,
} from "@sunny-os/api";
import {
  Button,
  clockTime,
  ErrorState,
  Panel,
  Segmented,
  Skeleton,
  shortDate,
  Tag,
  weekday,
} from "@sunny-os/ui";
import { Markdown } from "@sunny-os/ui/markdown";
import { useState } from "react";
import { BrainDump } from "../components/BrainDump";
import { Listen } from "../components/Listen";
import { api, confirmLink, report, toggleTask, useApp } from "../lib/core";
import { useResource } from "../lib/hooks";
import { useHotkeys } from "../lib/hotkeys";
import { navigate, useLocation } from "../lib/router";
import { useVoiceInfo } from "../lib/speech";

type Mode = "morning" | "night";

/** The debrief as markdown to be read out: what is on the page, without its buttons. */
function script(debrief: DebriefData): string {
  const line = ({ card, text }: DebriefLine) => {
    if (!card) return text ?? "";
    if (card.status === "dismissed") return "";
    return card.detail && card.kind !== "report" ? `${card.title}. ${card.detail}` : card.title;
  };
  return debrief.sections
    .map((section) => {
      const lines = section.lines.map(line).filter(Boolean);
      return [`## ${section.label}`, ...lines.map((text) => `- ${text}`)].join("\n");
    })
    .join("\n\n");
}

export default function Debrief() {
  const { query } = useLocation();
  const index = useResource(() => unwrap(api.GET("/api/debrief/index")), "index");
  const mode = (query.get("mode") as Mode | null) ?? index.data?.default_mode ?? null;
  const day = query.get("day");
  const today = index.data?.today ?? "";
  const days = index.data ? [...new Set([today, ...index.data.days])] : [];
  const go = (nextMode: Mode, nextDay: string | null) => {
    const params = new URLSearchParams({ mode: nextMode });
    if (nextDay && nextDay !== today) params.set("day", nextDay);
    navigate(`/debrief?${params}`, true);
  };
  // Days run newest first, so "[" steps back in time.
  const step = (by: 1 | -1) => {
    if (!mode) return;
    const next = days[days.indexOf(day ?? today) + by];
    if (next) go(mode, next);
  };
  useHotkeys({ "[": () => step(1), "]": () => step(-1) }, !!index.data);

  if (index.error || !index.data || !mode) {
    return (
      <div className="page narrow">
        <header className="page-head">
          <h1>Debrief</h1>
        </header>
        {index.error ? (
          <ErrorState title="Debrief is unavailable." onRetry={index.reload}>
            {index.error}
          </ErrorState>
        ) : (
          <Panel>
            <Skeleton lines={8} />
          </Panel>
        )}
      </div>
    );
  }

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
  const { speaks } = useVoiceInfo();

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
      <ErrorState title="Could not load this debrief." onRetry={debrief.reload}>
        {debrief.error}
      </ErrorState>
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
          <>
            <span className="caption">
              <span className="mono">
                {data.day} · {clockTime(data.generated_at)}
              </span>
              {data.reused ? " · prepared ahead" : ""}
            </span>
            {speaks && (
              <Listen
                id={`debrief:${mode}:${day}`}
                text={script(data)}
                label="Read this debrief aloud"
              />
            )}
          </>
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
          <BrainDump title="3 · Brain dump" writable={writable} onSaved={debrief.reload} />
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
        <label className="check">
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
    return <div>{line.text}</div>;
  }
  return (
    <div className="card" data-status={card.status}>
      <div className="grow stack tight">
        <div className="strong">{card.title}</div>
        {card.detail && card.kind !== "report" && <div className="dim">{card.detail}</div>}
        {open && <Markdown text={card.detail ?? ""} onLink={confirmLink} />}
      </div>
      <div className="row-actions">
        {card.status && card.status !== "open" && (
          <Tag tone={card.status === "approved" ? "brand" : "neutral"}>{card.status}</Tag>
        )}
        {card.actions?.map((action) => {
          if (action === "report") {
            return (
              <Button key={action} size="sm" active={open} onClick={() => setOpen(!open)}>
                Report
              </Button>
            );
          }
          if (!writable) return null;
          if (action === "run") {
            return (
              <Button key={action} tone="primary" size="sm" busy={running} onClick={onRun}>
                Run night jobs now
              </Button>
            );
          }
          return (
            <Button
              key={action}
              size="sm"
              tone={action === "approve" ? "primary" : "ghost"}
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
      actions={
        <span className="caption">
          Logging day <span className="mono">{checkin.data?.day}</span>
        </span>
      }
    >
      {checkin.error ? (
        <ErrorState title="Could not load the check-in." onRetry={checkin.reload}>
          {checkin.error}
        </ErrorState>
      ) : checkin.data ? (
        <div className="stack">
          {checkin.data.questions.map((q) => (
            <fieldset key={q.id} className="question">
              <legend>{q.prompt}</legend>
              <div className="row wrap">
                {q.options.map((option) => (
                  <Button
                    key={option}
                    size="sm"
                    disabled={!writable}
                    active={q.answer === option}
                    onClick={() => void answer(q.id, option, q.answer)}
                  >
                    {option}
                  </Button>
                ))}
                {!q.answer && <span className="caption">unanswered</span>}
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
