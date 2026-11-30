import { type Schemas, unwrap, type WidgetData } from "@sunny-os/api";
import { Button, Empty, Panel, Skeleton, shortDate, Tag, weekday } from "@sunny-os/ui";
import { useState } from "react";
import { BrainDump } from "../components/BrainDump";
import { api, report, toggleTask, useApp } from "../lib/core";

type Task = Schemas["TaskItem"];

/** The local calendar date as YYYY-MM-DD. */
const localDate = () => new Date().toLocaleDateString("en-CA");

export default function Todos() {
  const data = useApp((s) => s.widgets.tasks?.data) as WidgetData["tasks"] | null | undefined;
  const writable = useApp((s) => s.session?.scopes?.includes("chat") ?? false);
  return (
    <div className="page narrow">
      <header className="page-head">
        <h1>To-dos</h1>
        {data && <span className="mono faint">{data.open.length} open</span>}
      </header>
      {writable && (
        <Panel title="Add a to-do">
          <TaskForm
            label="Add"
            onSave={async (body) => {
              await unwrap(api.POST("/api/tasks", { body }));
            }}
          />
        </Panel>
      )}
      <Panel title="Open">
        {!data ? (
          <Skeleton lines={4} />
        ) : data.open.length ? (
          <ul className="list loose">
            {data.open.map((task) => (
              <Row key={task.id} task={task} writable={writable} />
            ))}
          </ul>
        ) : (
          <Empty>Nothing to do. Add one above, or use the brain dump below.</Empty>
        )}
      </Panel>
      {data && data.done_today.length > 0 && (
        <Panel title="Done today">
          <ul className="list loose">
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
        <Tag tone={late ? "alert" : "neutral"}>
          {late ? "overdue " : ""}
          {weekday(task.due)} {shortDate(task.due)}
        </Tag>
      )}
      {writable && (
        <div className="row">
          {!task.done && <Button onClick={() => setEditing(true)}>Edit</Button>}
          <Button
            tone={deleting ? "action" : "default"}
            onBlur={() => setDeleting(false)}
            onClick={async () => {
              if (!deleting) return setDeleting(true);
              try {
                await unwrap(api.DELETE("/api/tasks/{task_id}", { params }));
              } catch (error) {
                report(error);
              }
            }}
          >
            {deleting ? "Confirm delete" : "Delete"}
          </Button>
        </div>
      )}
    </li>
  );
}

function TaskForm({
  task,
  label,
  onSave,
  onCancel,
}: {
  task?: Task;
  label: string;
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
      <Button type="submit" tone="action" disabled={busy || !title.trim()}>
        {label}
      </Button>
      {onCancel && <Button onClick={onCancel}>Cancel</Button>}
    </form>
  );
}
