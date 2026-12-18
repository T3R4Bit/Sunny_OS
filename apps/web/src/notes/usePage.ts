/** Opens a page, keeps it in step with core, and hands its text and state to the view. */
import type { ChangeSet, Text } from "@codemirror/state";
import { type Schemas, unwrap } from "@sunny-os/api";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { api, notify, useApp } from "../lib/core";
import { navigate } from "../lib/router";
import { drafts, holdPage, readPage, savePage } from "./drafts";
import type { EditorHandle } from "./Editor";
import { type Change, difference, pageHref } from "./model";
import { PageSession, type SaveState } from "./session";

export type Detail = Schemas["PageDetail"];

const LEAVING_MS = 1500;

export interface OpenPage {
  page: Detail | null;
  error: string;
  retry: () => void;
  save: SaveState;
  /** Changes when the editor should start over. */
  editorKey: string;
  text: () => string;
  onEdit: (change: ChangeSet) => void;
  onText: (doc: Text) => void;
  onReady: () => void;
  flush: () => Promise<void>;
  /** The page is going away, so nothing more is saved to it. */
  leave: () => void;
  /** Sets or removes properties. */
  setProps: (props: Record<string, string | string[] | null>) => Promise<void>;
}

export function usePage(
  path: string,
  editor: RefObject<EditorHandle | null>,
  onMoved: (path: string) => void,
): OpenPage {
  const [page, setPage] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [save, setSave] = useState<SaveState>({ kind: "saved" });
  const [attempt, setAttempt] = useState(0);
  const changes = useApp((s) => s.pages);
  const link = useApp((s) => s.link);
  const session = useRef<PageSession | null>(null);
  const text = useRef<() => string>(() => "");
  /** Unsent text from an earlier visit, put in once the editor is there. */
  const waiting = useRef<Change | null>(null);
  const moved = useRef(onMoved);
  moved.current = onMoved;

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt asks for another try
  useEffect(() => {
    let live = true;
    const release = holdPage(path);
    setError("");
    void (async () => {
      try {
        const [draft, read] = await Promise.all([drafts.get(path), readPage(path)]);
        if (!live) return;
        // Core names the page as it is spelled, which an address may not.
        if (read.page.path !== path) return moved.current(read.page.path);
        const start = draft ? draft.known : read.page.text;
        text.current = () => start;
        session.current = new PageSession(
          draft ? { text: draft.known, version: draft.base } : read.page,
          {
            text: () => text.current(),
            apply: (change, by) => editor.current?.apply(change, by),
            save: (body, base) => savePage(path, body, base),
            keep: (next) => drafts.keep(path, next),
            drop: () => void drafts.drop(path),
            onState: (state) => live && setSave(state),
            onCopy: (copy) =>
              notify(`This page changed on the same lines elsewhere. Your text is in "${copy}".`, {
                to: pageHref(copy),
              }),
            onSaved: (saved) => live && setPage(saved),
            later: (work, ms) => {
              const timer = setTimeout(work, ms);
              return () => clearTimeout(timer);
            },
          },
        );
        // Text typed here earlier goes in as an edit, so it is sent and merged like any other.
        const unsent = draft && difference(draft.known, draft.text);
        if (draft && !unsent) void drafts.drop(path);
        waiting.current = unsent ?? null;
        setPage(read.page);
      } catch (reason) {
        if (live) setError(reason instanceof Error ? reason.message : "Request failed.");
      }
    })();
    const leaving = () => {
      if (document.visibilityState === "hidden") void session.current?.flush();
    };
    document.addEventListener("visibilitychange", leaving);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", leaving);
      session.current?.close();
      session.current = null;
      release();
    };
  }, [path, attempt]);

  // Changes made elsewhere: another device, Sunny, or Obsidian.
  useEffect(() => {
    const { revision, news } = changes;
    if (!revision || !session.current) return;
    if (news?.moved?.[path]) return moved.current(news.moved[path]);
    if (news?.gone?.includes(path)) {
      // When it was this window that trashed it, the page is about to close anyway.
      const timer = setTimeout(
        () => setSave({ kind: "refused", message: "", gone: true }),
        LEAVING_MS,
      );
      return () => clearTimeout(timer);
    }
    if (news && !news.paths.includes(path)) return;
    let live = true;
    unwrap(api.GET("/api/pages/item", { params: { query: { path } } }))
      .then((next) => {
        if (!live) return;
        session.current?.arrived(next);
        setPage(next);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [changes, path]);

  // Back in reach: send what waited.
  useEffect(() => {
    if (link === "open") void session.current?.flush();
  }, [link]);

  return {
    page,
    error,
    retry: () => setAttempt((n) => n + 1),
    save,
    editorKey: `${path}:${attempt}`,
    text: () => text.current(),
    onEdit: useCallback((change) => session.current?.edited(change), []),
    onText: useCallback((doc) => {
      text.current = () => doc.toString();
    }, []),
    onReady: () => {
      if (waiting.current) editor.current?.replace(waiting.current);
      waiting.current = null;
    },
    flush: async () => session.current?.flush(),
    leave: () => {
      session.current = null;
    },
    setProps: async (props) => {
      await session.current?.flush();
      const saved = await unwrap(api.PATCH("/api/pages/item", { body: { path, props } }));
      session.current?.arrived(saved.page);
      setPage(saved.page);
    },
  };
}

/** Goes to a page's address without leaving the old one in the history. */
export const replacePage = (path: string) => navigate(pageHref(path), true);
