import { type Schemas, unwrap, type WidgetData } from "@sunny-os/api";
import {
  Button,
  Confirm,
  Empty,
  ErrorState,
  Keys,
  Panel,
  Skeleton,
  shortDate,
  Tag,
  weekday,
} from "@sunny-os/ui";
import { useRef, useState } from "react";
import { BrainDump } from "../components/BrainDump";
import { api, report, toggleTask, useApp } from "../lib/core";
import { useHotkeys } from "../lib/hotkeys";

type Task = Schemas["TaskItem"];

/** The local calendar date as YYYY-MM-DD. */
const localDate = () => new Date().toLocaleDateString("en-CA");

export default function Todos() {
  const source = useApp((s) => s.widgets.tasks);
  const data = source?.data as WidgetData["tasks"] | null | undefined;
  const writable = useApp((s) => s.session?.scopes?.includes("chat") ?? false);
  const field = useRef<HTMLInputElement>(null);
  useHotkeys({ n: () => field.current?.focus() }, writable);

  return (
    <div className="page narrow">
      <header className="page-head">
        <h1>To-dos</h1>
        {data && <span className="caption">{data.open.length} open</span>}
      </header>
      {writable && (
        <Panel title="Add a to-do" actions={<Keys keys={["N"]} />}>
          <TaskForm
            field={field}
            label="Add"
            onSave={async (body) => {
              await unwrap(api.POST("/api/tasks", { body }));
            }}
          />
        </Panel>
      )}
      <Panel title="Open">
        {!data ? (
          source?.status === "error" || source?.status === "unconfigured" ? (
            <ErrorState title="To-dos are unavailable.">{source.error}</ErrorState>
          ) : (
            <Skeleton lines={4} />
          )
        ) : data.open.length ? (
          <ul className="list rows">
            {data.open.map((task) => (
              <Row key={task.id} task={task} writable={writable} />
            ))}
          </ul>
        ) : (
          <Empty>
            No open to-dos.
            {writable && " Add one above, or let the brain dump below find them in your notes."}
          </Empty>
        )}
      </Panel>
      {data && data.done_today.length > 0 && (
        <Panel title="Done today">
          <ul className="list rows">
            {data.done_today.map((task) => (
              <Row key={task.id} task={task} writable={writable} />
            ))}
          </ul>
        </Panel>
      )}
      {writable && <BrainDump writable />}
    </div>
  );
}

function Row({ task, writable }: { task: Task; writable: boolean }) {
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const params = { path: { task_id: task.id } };
  const late = !task.done && !!task.due && task.due < localDate();

  if (editing) {
    return (
      <li>
        <TaskForm
          task={task}
          label="Save"
          onCancel={() => setEditing(false)}
          onSave={async (body) => {
            await unwrap(api.PUT("/api/tasks/{task_id}", { params, body }));
            setEditing(false);
          }}
        />
      </li>
    );
  }
  return (
    <li className="todo">
      <label className="check grow">
        <input
          type="checkbox"
          checked={task.done}
          disabled={!writable}
          onChange={() => void toggleTask(task.id)}
        />
        <span className={task.done ? "done" : ""}>{task.title}</span>
      </label>
      {task.due && !task.done && (
        <Tag tone={late ? "danger" : "neutral"}>
          {late ? "overdue " : ""}
          {weekday(task.due)} {shortDate(task.due)}
        </Tag>
      )}
      {writable && (
        <div className="row-actions">
          {!task.done && (
            <Button tone="ghost" size="sm" onClick={() => setEditing(true)}>
              Edit
            </Button>
          )}
          <Button tone="ghost" size="sm" onClick={() => setDeleting(true)}>
            Delete
          </Button>
        </div>
      )}
      {deleting && (
        <Confirm
          title="Delete this to-do?"
          confirm="Delete"
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            try {
              await unwrap(api.DELETE("/api/tasks/{task_id}", { params }));
              setDeleting(false);
            } catch (error) {
              report(error);
            }
          }}
        >
          <p>{task.title}</p>
        </Confirm>
      )}
    </li>
  );
}

function TaskForm({
  task,
  label,
  field,
  onSave,
  onCancel,
}: {
  task?: Task;
  label: string;
  field?: React.Ref<HTMLInputElement>;
  onSave: (body: Schemas["TaskInput"]) => Promise<void>;
  onCancel?: () => void;
}) {
  const [title, setTitle] = useState(task?.title ?? "");
  const [due, setDue] = useState(task?.due ?? "");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="row wrap grow"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        try {
          await onSave({ title, due: due || null });
          if (!task) {
            setTitle("");
            setDue("");
          }
        } catch (error) {
          report(error);
        } finally {
          setBusy(false);
        }
      }}
    >
      <input
        ref={field}
        type="text"
        className="grow"
        aria-label="To-do"
        placeholder="What needs doing?"
        maxLength={200}
        spellCheck
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <input
        type="date"
        aria-label="Due date"
        value={due}
        onChange={(e) => setDue(e.target.value)}
      />
      <Button type="submit" tone="primary" busy={busy} disabled={!title.trim()}>
        {label}
      </Button>
      {onCancel && (
        <Button tone="ghost" onClick={onCancel}>
          Cancel
        </Button>
      )}
    </form>
  );
}
