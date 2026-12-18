/**
 * The text of a page. CodeMirror edits the markdown itself, so a page is saved exactly as written.
 * It lives in a shadow root: there its styles are constructed sheets, which the content security
 * policy allows, rather than style elements, which it blocks.
 */
import { autocompletion } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownKeymap, markdownLanguage } from "@codemirror/lang-markdown";
import { indentUnit } from "@codemirror/language";
import {
  Annotation,
  type ChangeSet,
  EditorSelection,
  EditorState,
  type Text,
  Transaction,
} from "@codemirror/state";
import { drawSelection, EditorView, keymap, placeholder } from "@codemirror/view";
import { useEffect, useImperativeHandle, useRef } from "react";
import { type Follow, followHere, linkClicks, livePreview, look } from "./live";
import { blockMenu, pageMenu } from "./menus";
import type { Change, PageRow } from "./model";
import { showWriting, writing } from "./writing";

/** Marks a change that came from core, so it is not sent back. */
const Arrived = Annotation.define<boolean>();

export interface EditorHandle {
  /** A change from core. It is not an edit made here, so Undo skips it. */
  apply(change: ChangeSet, by?: string): void;
  /** An edit made here, as if typed. */
  replace(change: Change): void;
  focus(): void;
}

/** Puts marks around the selection, or takes them away when it has them. */
function wrap(marks: string) {
  return (view: EditorView): boolean => {
    if (view.state.readOnly) return false;
    const size = marks.length;
    view.dispatch(
      view.state.changeByRange((range) => {
        const around = (from: number, to: number) => view.state.sliceDoc(Math.max(0, from), to);
        if (
          around(range.from - size, range.from) === marks &&
          around(range.to, range.to + size) === marks
        ) {
          return {
            changes: [
              { from: range.from - size, to: range.from },
              { from: range.to, to: range.to + size },
            ],
            range: EditorSelection.range(range.from - size, range.to - size),
          };
        }
        return {
          changes: [
            { from: range.from, insert: marks },
            { from: range.to, insert: marks },
          ],
          range: EditorSelection.range(range.from + size, range.to + size),
        };
      }),
      { userEvent: "input", scrollIntoView: true },
    );
    return true;
  };
}

export function Editor({
  ref,
  initial,
  readOnly,
  label,
  pages,
  follow,
  onEdit,
  onText,
  onReady,
}: {
  ref: React.Ref<EditorHandle>;
  /** The text to start with. Later changes go through the handle. */
  initial: string;
  readOnly: boolean;
  label: string;
  pages: () => PageRow[];
  follow: Follow;
  /** Every edit made here. */
  onEdit: (changes: ChangeSet) => void;
  /** The text after any change. */
  onText: (text: Text) => void;
  /** The editor can take changes from now on. */
  onReady: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef({ pages, follow, onEdit, onText });
  latest.current = { pages, follow, onEdit, onText };

  // biome-ignore lint/correctness/useExhaustiveDependencies: one editor per page; the page keys it
  useEffect(() => {
    const node = host.current!;
    const root = node.shadowRoot ?? node.attachShadow({ mode: "open" });
    const links: Follow = {
      page: (target) => latest.current.follow.page(target),
      url: (href) => latest.current.follow.url(href),
    };
    // Keys the rest of the app also listens for stop here while the text has focus.
    const key = (name: string, run: (view: EditorView) => boolean) => ({
      key: name,
      run,
      stopPropagation: true,
    });
    const editor = new EditorView({
      root,
      parent: root,
      state: EditorState.create({
        doc: initial,
        extensions: [
          markdown({ base: markdownLanguage, addKeymap: false, completeHTMLTags: false }),
          history(),
          drawSelection(),
          EditorView.lineWrapping,
          indentUnit.of("  "),
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
          EditorView.contentAttributes.of({
            "aria-label": label,
            spellcheck: "true",
            autocapitalize: "sentences",
            autocorrect: "on",
          }),
          placeholder(readOnly ? "This page is empty." : "Write, or press / for blocks"),
          autocompletion({
            override: [blockMenu, pageMenu(() => latest.current.pages())],
            icons: false,
          }),
          keymap.of([
            key("Mod-b", wrap("**")),
            key("Mod-i", wrap("*")),
            key("Mod-e", wrap("`")),
            key("Mod-Enter", (v) => followHere(v, links)),
            ...markdownKeymap,
            ...historyKeymap,
            indentWithTab,
            ...defaultKeymap,
          ]),
          livePreview,
          writing,
          linkClicks(links),
          look,
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return;
            latest.current.onText(update.state.doc);
            for (const tr of update.transactions) {
              if (tr.docChanged && !tr.annotation(Arrived)) latest.current.onEdit(tr.changes);
            }
          }),
        ],
      }),
    });
    view.current = editor;
    onReady();
    return () => {
      editor.destroy();
      view.current = null;
    };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      apply: (change, by) =>
        view.current?.dispatch({
          changes: change,
          effects: by ? showWriting(change, by) : [],
          annotations: [Arrived.of(true), Transaction.addToHistory.of(false)],
        }),
      replace: (change) => view.current?.dispatch({ changes: change, userEvent: "input.replace" }),
      focus: () => view.current?.focus(),
    }),
    [],
  );

  return <div ref={host} className="editor" data-editor />;
}
