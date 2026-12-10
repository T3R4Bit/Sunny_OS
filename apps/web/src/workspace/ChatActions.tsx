/** Renaming a chat in place, and moving it into a project. */
import { unwrap } from "@sunny-os/api";
import { Button, Dialog, Empty, ErrorState, Skeleton } from "@sunny-os/ui";
import { useState } from "react";
import { api, report } from "../lib/core";
import { useResource } from "../lib/hooks";
import { navigate } from "../lib/router";

/** The chat's title; click it (or type /rename) to edit. Enter saves, Escape cancels. */
export function ChatTitle({
  id,
  profile,
  title,
  editing,
  writable,
  onEditing,
  onSaved,
}: {
  id: string;
  profile: string;
  title: string;
  editing: boolean;
  writable: boolean;
  onEditing: (editing: boolean) => void;
  onSaved: (title: string) => void;
}) {
  const [value, setValue] = useState(title);
  const [busy, setBusy] = useState(false);
  if (!editing || !writable) {
    return (
      <h2 className="canvas-title truncate">
        {writable ? (
          <button
            type="button"
            className="title-button truncate"
            title="Rename"
            onClick={() => {
              setValue(title);
              onEditing(true);
            }}
          >
            {title}
          </button>
        ) : (
          title
        )}
      </h2>
    );
  }
  const save = async () => {
    const next = value.trim();
    if (!next || next === title) return onEditing(false);
    setBusy(true);
    try {
      await unwrap(
        api.PATCH("/api/chats/{chat_id}", {
          params: { path: { chat_id: id } },
          body: { profile, title: next },
        }),
      );
      onSaved(next);
      onEditing(false);
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="canvas-title-edit"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <input
        type="text"
        aria-label="Chat title"
        // biome-ignore lint/a11y/noAutofocus: the field opens because the title was clicked
        autoFocus
        disabled={busy}
        value={value}
        maxLength={200}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onEditing(false);
          }
        }}
        onBlur={() => onEditing(false)}
      />
    </form>
  );
}

export function MoveDialog({
  id,
  profile,
  onClose,
}: {
  id: string;
  profile: string;
  onClose: () => void;
}) {
  const workspaces = useResource(
    () => unwrap(api.GET("/api/workspaces", { params: { query: { profile } } })),
    `workspaces:${profile}`,
  );
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const chosen = value || workspaces.data?.items[0]?.path || "";
  return (
    <Dialog title="Move to project" onClose={onClose}>
      <form
        className="stack"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          try {
            await unwrap(
              api.POST("/api/chats/{chat_id}/move", {
                params: { path: { chat_id: id } },
                body: { profile, cwd: chosen },
              }),
            );
            onClose();
            navigate("/chats", true);
          } catch (error) {
            report(error);
          } finally {
            setBusy(false);
          }
        }}
      >
        {workspaces.error && (
          <ErrorState title="Could not list projects." onRetry={workspaces.reload}>
            {workspaces.error}
          </ErrorState>
        )}
        {!workspaces.data && !workspaces.error && <Skeleton lines={2} />}
        {workspaces.data &&
          (workspaces.data.items.length ? (
            <label className="field">
              Project
              <select value={chosen} onChange={(e) => setValue(e.target.value)}>
                {workspaces.data.items.map((w) => (
                  <option key={w.path} value={w.path}>
                    {w.name} · {w.path}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <Empty>No projects in the {profile} profile.</Empty>
          ))}
        <div className="actions">
          <Button type="submit" tone="primary" busy={busy} disabled={!chosen}>
            Move
          </Button>
          <Button tone="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
