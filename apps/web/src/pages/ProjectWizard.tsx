/** Three questions, a look at what will be made, then the folder. */
import { type Schemas, unwrap } from "@sunny-os/api";
import { Button, Dialog, Empty, ErrorState, Skeleton, Tag } from "@sunny-os/ui";
import { useState } from "react";
import { api, report } from "../lib/core";
import { useResource } from "../lib/hooks";

type Answers = Schemas["ProjectAnswers"];
type Plan = Schemas["ProjectPlan"];

const LIMITS: Record<keyof Answers, number> = { name: 80, area: 80, goal: 300 };

export default function ProjectWizard({ onClose }: { onClose: () => void }) {
  const info = useResource(() => unwrap(api.GET("/api/wizard")), "wizard");
  const [answers, setAnswers] = useState<Answers>({ name: "", area: "", goal: "" });
  const [step, setStep] = useState(0);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async (path: "/api/wizard/preview" | "/api/wizard/create") => {
    setBusy(true);
    try {
      setPlan(await unwrap(api.POST(path, { body: answers })));
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  };

  const questions = info.data?.questions ?? [];
  const question = questions[step];
  const body = () => {
    if (info.error) {
      return (
        <ErrorState title="The wizard is unavailable." onRetry={info.reload}>
          {info.error}
        </ErrorState>
      );
    }
    if (!info.data) return <Skeleton lines={4} />;
    if (!info.data.available) return <Empty>{info.data.reason}</Empty>;
    if (plan?.created) {
      return (
        <div className="stack" role="status">
          <p>Created {plan.folder}.</p>
          <p className="mono faint command">{plan.path}</p>
          <div className="actions">
            <Button tone="primary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      );
    }
    if (plan) {
      return (
        <div className="stack">
          {plan.ok ? (
            <>
              <p>This folder will be made:</p>
              <p className="mono command">{plan.path}</p>
              {plan.files?.map((file) => (
                <details key={file.name}>
                  <summary className="mono">{file.name}</summary>
                  <pre className="mono faint command">{file.content}</pre>
                </details>
              ))}
            </>
          ) : (
            <p className="tone-danger tinted" role="alert">
              {plan.error}
            </p>
          )}
          <div className="actions">
            {plan.ok && (
              <Button tone="primary" busy={busy} onClick={() => void send("/api/wizard/create")}>
                Create folder
              </Button>
            )}
            <Button tone="ghost" onClick={() => setPlan(null)}>
              Back
            </Button>
          </div>
        </div>
      );
    }
    if (!question) return null;
    const value = answers[question.id];
    const last = step === questions.length - 1;
    return (
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (!value.trim() || busy) return;
          if (last) void send("/api/wizard/preview");
          else setStep(step + 1);
        }}
      >
        <span className="caption">
          Question {step + 1} of {questions.length}
        </span>
        <label className="field" key={question.id}>
          {question.text}
          <input
            type="text"
            // biome-ignore lint/a11y/noAutofocus: one question per step, inside a dialog
            autoFocus
            value={value}
            maxLength={LIMITS[question.id]}
            list={question.id === "area" ? "wizard-areas" : undefined}
            onChange={(e) => setAnswers({ ...answers, [question.id]: e.target.value })}
          />
        </label>
        {question.id === "area" && (
          <>
            <datalist id="wizard-areas">
              {info.data.areas.map((area) => (
                <option key={area} value={area} />
              ))}
            </datalist>
            <span className="caption">
              {info.data.areas.length
                ? `Existing: ${info.data.areas.join(", ")}. A new name makes a new area.`
                : "No areas yet. This makes the first one."}
            </span>
          </>
        )}
        <div className="actions">
          <Button type="submit" tone="primary" busy={busy} disabled={!value.trim()}>
            {last ? "Preview" : "Next"}
          </Button>
          {step > 0 && (
            <Button tone="ghost" onClick={() => setStep(step - 1)}>
              Back
            </Button>
          )}
        </div>
      </form>
    );
  };

  return (
    <Dialog title="New project" onClose={onClose}>
      {info.data?.fixture && (
        <div className="row">
          <Tag>fixture folder</Tag>
        </div>
      )}
      {body()}
    </Dialog>
  );
}
