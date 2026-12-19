/**
 * The composer: text, / commands, @ server files, and voice when speech to text is set up.
 * Enter sends, Shift Enter starts a new line; while a menu is open the arrows and Enter drive it.
 */
import { type FileList, unwrap } from "@sunny-os/api";
import { Button, ErrorState, Keys, Skeleton } from "@sunny-os/ui";
import { type Ref, useEffect, useRef, useState } from "react";
import { api, report } from "../lib/core";
import { useResource } from "../lib/hooks";
import { unlock, willRead } from "../lib/speech";
import { CommandList, type ListItem, stepThrough } from "./CommandList";
import { matchSlash, parseSlash } from "./model";
import { useVoice } from "./voice";

type Menu = { kind: "slash" } | { kind: "files"; path: string };

export interface OmnibarProps {
  inChat: boolean;
  disabled?: boolean;
  placeholder: string;
  field?: Ref<HTMLTextAreaElement>;
  /** Speech to text is set up, so the voice button can show. */
  voice: boolean;
  /** Text and attachments to put back, such as a first message that could not be sent. */
  draft?: { text: string; attachments: string[] } | null;
  onListening?: (listening: boolean) => void;
  /** `spoken` says the message was dictated, so the reply may be read out. */
  onSend: (text: string, attachments: string[], spoken: boolean) => Promise<boolean>;
  onCommand: (name: string, rest: string) => void;
}

function FileMenu({
  path,
  active,
  onHover,
  onPick,
  onItems,
}: {
  path: string;
  active: number;
  onHover: (i: number) => void;
  onPick: (item: { path: string; directory: boolean }) => void;
  onItems: (items: { path: string; directory: boolean }[]) => void;
}) {
  const files = useResource<FileList>(
    () => unwrap(api.GET("/api/files", { params: { query: { path } } })),
    `files:${path}`,
  );
  const current = files.data?.path ?? path;
  const parent = current.split("/").slice(0, -1).join("/");
  const entries = [
    ...(current ? [{ path: parent, name: "..", directory: true }] : []),
    ...(files.data?.entries ?? []),
  ];
  const signature = entries.map((e) => e.path).join("|");
  // biome-ignore lint/correctness/useExhaustiveDependencies: the signature stands for the entries
  useEffect(() => onItems(entries), [signature]);
  return (
    <>
      <div className="menu-head">
        <span className="mono faint truncate">{current || "Server files"}</span>
        <Keys keys={["Esc"]} />
      </div>
      {files.error && <ErrorState onRetry={files.reload}>{files.error}</ErrorState>}
      {!files.data && !files.error && <Skeleton lines={4} />}
      {files.data && (
        <CommandList
          id="file-menu"
          className="menu-results"
          label="Server files"
          items={entries.map(
            (entry): ListItem => ({
              id: entry.path || "..",
              title: `${entry.name}${entry.directory && entry.name !== ".." ? "/" : ""}`,
            }),
          )}
          active={active}
          onHover={onHover}
          onPick={(i) => onPick(entries[i]!)}
          empty="Nothing in this folder."
        />
      )}
    </>
  );
}

export function Omnibar({
  inChat,
  disabled,
  placeholder,
  field,
  voice,
  draft,
  onListening,
  onSend,
  onCommand,
}: OmnibarProps) {
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<string[]>([]);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState("");
  const [entries, setEntries] = useState<{ path: string; directory: boolean }[]>([]);
  const [spoken, setSpoken] = useState(false);
  const mic = useVoice((heard) => {
    setText((current) => (current ? `${current} ${heard}` : heard));
    setSpoken(true);
  });
  const local = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => onListening?.(mic.listening), [mic.listening, onListening]);

  useEffect(() => {
    if (!draft) return;
    setText(draft.text);
    setAttachments(draft.attachments);
  }, [draft]);

  const slash = menu?.kind === "files" ? null : matchSlash(text, inChat);
  const slashOpen = !!slash && dismissed !== text;
  const open: Menu | null = menu ?? (slashOpen ? { kind: "slash" } : null);
  const count = open?.kind === "slash" ? (slash?.length ?? 0) : entries.length;
  const index = Math.min(active, Math.max(0, count - 1));

  const reset = () => {
    setText("");
    setSpoken(false);
    setAttachments([]);
    setMenu(null);
    setActive(0);
  };

  const runSlash = (name: string, rest = "") => {
    if (name === "ask" && !rest) {
      setText("/ask ");
      setDismissed("/ask ");
      return;
    }
    reset();
    onCommand(name, rest);
  };

  const pickFile = (item: { path: string; directory: boolean }) => {
    if (item.directory) {
      setMenu({ kind: "files", path: item.path });
      setActive(0);
      return;
    }
    setAttachments((current) => [...new Set([...current, item.path])]);
    setMenu(null);
  };

  const submit = async () => {
    const message = text.trim();
    if (!message) return;
    const command = parseSlash(message);
    if (command) return runSlash(command[0], command[1]);
    const sent = attachments;
    // Here, because a browser only starts sound from the press itself.
    if (willRead(spoken)) unlock();
    reset();
    if (!(await onSend(message, sent, spoken))) {
      setText(message);
      setSpoken(spoken);
      setAttachments(sent);
    }
  };

  return (
    <form
      className="omnibar"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {open && (
        <div className="omnibar-menu enter">
          {open.kind === "slash" ? (
            <CommandList
              id="slash-menu"
              className="menu-results"
              label="Commands"
              items={(slash ?? []).map((c) => ({ id: c.name, title: `/${c.name}`, hint: c.hint }))}
              active={index}
              onHover={setActive}
              onPick={(i) => runSlash(slash![i]!.name)}
              empty="No command by that name."
            />
          ) : (
            <FileMenu
              path={open.path}
              active={index}
              onHover={setActive}
              onPick={pickFile}
              onItems={setEntries}
            />
          )}
        </div>
      )}
      {attachments.length > 0 && (
        <div className="row wrap">
          {attachments.map((path) => (
            <Button
              key={path}
              size="sm"
              aria-label={`Remove ${path.split("/").pop()}`}
              title="Remove attachment"
              onClick={() => setAttachments((c) => c.filter((p) => p !== path))}
            >
              <span className="mono">@{path.split("/").pop()}</span> ×
            </Button>
          ))}
        </div>
      )}
      <textarea
        ref={(node) => {
          local.current = node;
          if (typeof field === "function") field(node);
          else if (field) (field as { current: HTMLTextAreaElement | null }).current = node;
        }}
        className="omnibar-field"
        rows={1}
        aria-label="Message"
        aria-controls={open ? (open.kind === "slash" ? "slash-menu" : "file-menu") : undefined}
        aria-activedescendant={
          open?.kind === "slash" && slash?.[index] ? `slash-menu-${slash[index].name}` : undefined
        }
        placeholder={placeholder}
        disabled={disabled}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (!e.target.value) setSpoken(false);
          setActive(0);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (open) {
            const next = stepThrough(event.key, index, count);
            if (next != null) {
              event.preventDefault();
              setActive(next);
              return;
            }
            if (event.key === "Escape") {
              event.preventDefault();
              setMenu(null);
              setDismissed(text);
              return;
            }
            if (event.key === "Enter" || event.key === "Tab") {
              event.preventDefault();
              if (open.kind === "slash" && slash?.[index]) runSlash(slash[index].name);
              else if (open.kind === "files" && entries[index]) pickFile(entries[index]);
              return;
            }
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            void submit();
            return;
          }
          const before = text.slice(0, event.currentTarget.selectionStart);
          if (event.key === "@" && /(^|\s)$/.test(before)) {
            event.preventDefault();
            setMenu({ kind: "files", path: "" });
            setActive(0);
          }
        }}
      />
      <div className="omnibar-foot">
        <span className="caption omnibar-hints">
          <Keys keys={["/"]} /> commands <Keys keys={["@"]} /> files <Keys keys={["Enter"]} /> send
        </span>
        <div className="row">
          {voice && mic.supported && (
            <Button
              tone="ghost"
              size="sm"
              active={mic.listening}
              busy={mic.busy}
              aria-label={mic.listening ? "Stop listening" : "Speak a message"}
              onClick={() => (mic.listening ? mic.stop() : void mic.start().catch(report))}
            >
              {mic.listening ? "Stop" : "Voice"}
            </Button>
          )}
          <Button
            tone="ghost"
            size="sm"
            title="Attach a server file"
            active={open?.kind === "files"}
            onClick={() => {
              setMenu(open?.kind === "files" ? null : { kind: "files", path: "" });
              setActive(0);
              local.current?.focus();
            }}
          >
            @
          </Button>
          <Button type="submit" tone="primary" size="sm" disabled={disabled || !text.trim()}>
            Send
          </Button>
        </div>
      </div>
    </form>
  );
}
