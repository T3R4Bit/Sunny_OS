/** The owner's devices and how to sign in to them: the list Sunny works from. */
import { ApiError, type Schemas, unwrap } from "@sunny-os/api";
import {
  ago,
  Button,
  Confirm,
  Dialog,
  Empty,
  ErrorState,
  Panel,
  Skeleton,
  Status,
  Tag,
} from "@sunny-os/ui";
import { type ReactNode, useRef, useState } from "react";
import { api, notify, report, useScope } from "../lib/core";
import { useResource } from "../lib/hooks";

type Machine = Schemas["Machine"];
type Entry = Schemas["MachineIn"];
type Login = Schemas["MachineLogin"];
type Share = Schemas["MachineShare"];

const KINDS: Record<Entry["kind"], string> = {
  server: "Server",
  computer: "Computer",
  phone: "Phone",
  tablet: "Tablet",
  tv: "TV",
  display: "Display",
  other: "Other",
};
const METHODS: Record<Login["method"], string> = {
  key: "SSH key",
  password: "Password",
  other: "Other",
};
const NEW_LOGIN: Login = {
  user: "",
  port: 22,
  method: "key",
  kept_at: "",
  note: "",
  sunny: false,
};
const MAX_LOGINS = 12;

const path = (id: string) => ({ params: { path: { machine_id: id } } });
/** Core explains a refused entry in words. A value of the wrong shape only answers 422. */
function said(error: unknown): string {
  if (error instanceof ApiError && error.status === 422 && error.message.startsWith("request"))
    return "A value does not fit. Addresses are names or IPs alone, with no http://, user or port.";
  return error instanceof Error ? error.message : String(error);
}
/** Commas, spaces or lines between addresses. */
const split = (text: string) => text.split(/[\s,]+/).filter(Boolean);

function Select<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Record<T, string>;
  onChange: (value: T) => void;
}) {
  return (
    <label className="field">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {(Object.keys(options) as T[]).map((key) => (
          <option key={key} value={key}>
            {options[key]}
          </option>
        ))}
      </select>
    </label>
  );
}

function Text({
  label,
  value,
  onChange,
  placeholder,
  max = 200,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  max?: number;
}) {
  return (
    <label className="field">
      {label}
      <input
        type="text"
        value={value}
        maxLength={max}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function LoginFields({
  login,
  index,
  onChange,
  onRemove,
}: {
  login: Login;
  index: number;
  onChange: (next: Login) => void;
  onRemove: () => void;
}) {
  const set = (change: Partial<Login>) => onChange({ ...login, ...change });
  return (
    <fieldset className="login-fields stack">
      <legend className="label">Login {index + 1}</legend>
      <div className="split tight">
        <Text label="User name" value={login.user} max={64} onChange={(user) => set({ user })} />
        <label className="field">
          Port
          <input
            type="number"
            min={1}
            max={65535}
            value={login.port || ""}
            onChange={(e) => set({ port: Number(e.target.value) })}
          />
        </label>
        <Select
          label="Signs in with"
          value={login.method}
          options={METHODS}
          onChange={(method) => set({ method })}
        />
      </div>
      <Text
        label="Where the key or password is kept"
        value={login.kept_at}
        placeholder="Vaultwarden, or the key file's path. Never the password itself"
        onChange={(kept_at) => set({ kept_at })}
      />
      <Text label="Note" value={login.note} onChange={(note) => set({ note })} />
      <div className="row spread">
        <label className="check">
          <input
            type="checkbox"
            checked={login.sunny}
            onChange={(e) => set({ sunny: e.target.checked })}
          />
          <span>Sunny may use this login</span>
        </label>
        <Button tone="ghost" size="sm" onClick={onRemove}>
          Remove login
        </Button>
      </div>
      {login.sunny && login.method === "key" && (
        <p className="caption">
          The key has to be on the machine Sunny runs on. A key on your own computer is out of its
          reach.
        </p>
      )}
    </fieldset>
  );
}

function Editor({
  existing,
  onSaved,
  onClose,
}: {
  existing: Machine | null;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(existing?.name ?? "");
  const [kind, setKind] = useState<Entry["kind"]>(existing?.kind ?? "server");
  const [addresses, setAddresses] = useState(existing?.addresses.join(", ") ?? "");
  const [note, setNote] = useState(existing?.note ?? "");
  const nextKey = useRef(0);
  const keyed = (login: Login) => ({ key: nextKey.current++, login });
  const [logins, setLogins] = useState(() => (existing?.logins ?? []).map(keyed));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ready =
    !!name.trim() &&
    split(addresses).length > 0 &&
    logins.every(({ login }) => login.user.trim() && login.port);

  const save = async () => {
    setBusy(true);
    setError("");
    const body = {
      name,
      kind,
      addresses: split(addresses),
      note,
      logins: logins.map(({ login }) => login),
    };
    try {
      await unwrap<unknown>(
        existing
          ? api.PUT("/api/machines/{machine_id}", { ...path(existing.id), body })
          : api.POST("/api/machines", { body }),
      );
      onSaved();
    } catch (reason) {
      setError(said(reason));
      setBusy(false);
    }
  };

  return (
    <Dialog title={existing ? `Edit ${existing.name}` : "Add a device"} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready && !busy) void save();
        }}
      >
        <div className="split tight">
          <Text label="Name" value={name} max={60} onChange={setName} />
          <Select label="Kind" value={kind} options={KINDS} onChange={setKind} />
        </div>
        <Text
          label="Addresses"
          value={addresses}
          max={1600}
          placeholder="100.64.0.7, 192.168.1.10, nas.example.ts.net"
          onChange={setAddresses}
        />
        <Text label="What it is for" value={note} onChange={setNote} />
        {logins.map(({ key, login }, index) => (
          <LoginFields
            key={key}
            login={login}
            index={index}
            onChange={(next) =>
              setLogins(logins.map((row) => (row.key === key ? { key, login: next } : row)))
            }
            onRemove={() => setLogins(logins.filter((row) => row.key !== key))}
          />
        ))}
        <div>
          <Button
            size="sm"
            disabled={logins.length >= MAX_LOGINS}
            onClick={() => setLogins([...logins, keyed(NEW_LOGIN)])}
          >
            Add login
          </Button>
        </div>
        {error && (
          <p className="tone-danger tinted" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <Button type="submit" tone="primary" busy={busy} disabled={!ready}>
            Save
          </Button>
          <Button tone="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Importer({ onSaved, onClose }: { onSaved: () => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const read = async () => {
    setBusy(true);
    setError("");
    try {
      const found = await unwrap(api.POST("/api/machines/import", { body: { text } }));
      if (found.added.length + found.updated.length === 0) {
        setError("Nothing new was found in that text.");
        setBusy(false);
        return;
      }
      notify(`${found.added.length} added, ${found.updated.length} updated.`);
      onSaved();
    } catch (reason) {
      setError(said(reason));
      setBusy(false);
    }
  };
  return (
    <Dialog title="Import devices" onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim() && !busy) void read();
        }}
      >
        <p>
          Paste what <span className="mono">tailscale status</span> prints, your SSH config (
          <span className="mono">~/.ssh/config</span>), or both. Key files are never read, only
          where they are.
        </p>
        <label className="field">
          Pasted text
          <textarea
            className="mono"
            rows={10}
            value={text}
            maxLength={40_000}
            spellCheck={false}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <p className="caption">
          Devices already listed keep what you wrote. Imported logins start as yours only.
        </p>
        {error && (
          <p className="tone-danger tinted" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <Button type="submit" tone="primary" busy={busy} disabled={!text.trim()}>
            Import
          </Button>
          <Button tone="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Row({ machine, actions }: { machine: Machine; actions?: ReactNode }) {
  const logins = machine.logins ?? [];
  return (
    <li className="reminder" data-device={machine.name}>
      <div className="grow stack tight">
        <div className="row wrap">
          <span className="strong">{machine.name}</span>
          <Tag>{KINDS[machine.kind]}</Tag>
        </div>
        <div className="caption mono">{machine.addresses.join(" · ")}</div>
        {machine.note && <div className="caption">{machine.note}</div>}
        {logins.map((login) => (
          <div key={`${login.user}:${login.port}:${login.kept_at}`} className="stack tight login">
            <div className="row wrap">
              <span className="mono">
                {login.user} :{login.port}
              </span>
              <Tag tone={login.sunny ? "brand" : "neutral"}>
                {login.sunny ? "Sunny may use" : "yours only"}
              </Tag>
            </div>
            <div className="caption">
              {METHODS[login.method]}
              {login.kept_at && (
                <>
                  , kept at <span className="mono">{login.kept_at}</span>
                </>
              )}
              {login.note && `. ${login.note}`}
            </div>
          </div>
        ))}
        {logins.length === 0 && <div className="caption">No login listed.</div>}
      </div>
      {actions && <div className="row-actions">{actions}</div>}
    </li>
  );
}

function Shared({ share, busy, onSend }: { share: Share; busy: boolean; onSend?: () => void }) {
  if (share.state === "empty") return null;
  const text = busy
    ? "Sending the list to Sunny"
    : {
        sent: `Sunny has this list, sent ${share.sent_at ? ago(share.sent_at) : "just now"}`,
        waiting: "Sunny does not have the latest changes yet",
        failed: `Sunny does not have the latest changes: ${share.error}`,
      }[share.state];
  const tone = share.state === "sent" ? "ok" : share.state === "failed" ? "danger" : "warning";
  return (
    <div className="row wrap spread" role="status" aria-label="Sunny's copy">
      <Status tone={busy ? "warning" : tone}>{text}</Status>
      {onSend && share.state !== "sent" && (
        <Button size="sm" busy={busy} onClick={onSend}>
          Send now
        </Button>
      )}
    </div>
  );
}

/** ``onChanged`` lets the page draw its map again. */
export default function Devices({ onChanged }: { onChanged: () => void }) {
  const admin = useScope("admin");
  const list = useResource(() => unwrap(api.GET("/api/machines")), "machines");
  const [editing, setEditing] = useState<Machine | "new" | null>(null);
  const [importing, setImporting] = useState(false);
  const [deleting, setDeleting] = useState<Machine | null>(null);
  const [sending, setSending] = useState(false);
  const { data, reload } = list;

  // Core also sends changes by itself; asking here shows at once whether Sunny got them.
  const send = async () => {
    setSending(true);
    try {
      await unwrap(api.POST("/api/machines/share"));
    } catch (error) {
      report(error);
    } finally {
      setSending(false);
      reload();
    }
  };
  const changed = () => {
    setEditing(null);
    setImporting(false);
    reload();
    onChanged();
    void send();
  };

  return (
    <Panel
      title="Devices and logins"
      className="span-all"
      actions={
        admin && (
          <>
            <Button size="sm" onClick={() => setImporting(true)}>
              Import
            </Button>
            <Button size="sm" tone="primary" onClick={() => setEditing("new")}>
              Add device
            </Button>
          </>
        )
      }
    >
      {list.error && (
        <ErrorState title="Could not load the devices." onRetry={reload}>
          {list.error}
        </ErrorState>
      )}
      {!data && !list.error && <Skeleton lines={6} />}
      {data && (
        <div className="stack">
          {data.machines.length === 0 ? (
            <Empty>No devices listed. Sunny does not know your devices or their logins.</Empty>
          ) : (
            <ul className="list rows">
              {data.machines.map((machine) => (
                <Row
                  key={machine.id}
                  machine={machine}
                  actions={
                    admin && (
                      <>
                        <Button tone="ghost" size="sm" onClick={() => setEditing(machine)}>
                          Edit
                        </Button>
                        <Button tone="ghost" size="sm" onClick={() => setDeleting(machine)}>
                          Delete
                        </Button>
                      </>
                    )
                  }
                />
              ))}
            </ul>
          )}
          <Shared share={data.share} busy={sending} onSend={admin ? send : undefined} />
          <p className="caption">
            Sunny reads this list, and so does the model it runs on. Passwords and keys are not
            stored here, only where they are kept.
          </p>
        </div>
      )}
      {editing && (
        <Editor
          existing={editing === "new" ? null : editing}
          onSaved={changed}
          onClose={() => setEditing(null)}
        />
      )}
      {importing && <Importer onSaved={changed} onClose={() => setImporting(false)} />}
      {deleting && (
        <Confirm
          title="Delete this device?"
          confirm="Delete"
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            try {
              await unwrap(api.DELETE("/api/machines/{machine_id}", path(deleting.id)));
              changed();
            } catch (error) {
              report(error);
            }
            setDeleting(null);
          }}
        >
          <p>
            {deleting.name} and its logins leave the list and Sunny's copy. Nothing changes on the
            device.
          </p>
        </Confirm>
      )}
    </Panel>
  );
}
