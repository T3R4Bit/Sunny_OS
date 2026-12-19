/**
 * The text of a page. CodeMirror edits the markdown itself, so a page is saved exactly as written.
 * It lives in a shadow root: there its styles are constructed sheets, which the content security
 * policy allows, rather than style elements, which it blocks.
 */
import { autocompletion } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownKeymap, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { openSearchPanel, search, searchKeymap } from "@codemirror/search";
import {
  Annotation,
  type ChangeSet,
  EditorSelection,
  EditorState,
  type Extension,
  type Text,
  Transaction,
} from "@codemirror/state";
import { drawSelection, EditorView, keymap, placeholder } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import { report } from "../lib/core";
import { Handles, shiftBlock } from "./Handles";
import { type Follow, followHere, linkClicks, livePreview, look, propsLength } from "./live";
import { type BlockActions, blockMenu, pageMenu } from "./menus";
import type { Change, PageRow } from "./model";
import { type Around, moreBlocks } from "./more";
import { insertFiles, pasting } from "./paste";
import { type Files, richBlocks } from "./rich";
import { showWriting, writing } from "./writing";

/** Marks a change that came from core, so it is not sent back. */
const Arrived = Annotation.define<boolean>();
/** Marks an edit that may reach the properties, which typing may not. */
const Whole = Annotation.define<boolean>();

export interface EditorHandle {
  /** A change from core. It is not an edit made here, so Undo skips it. */
  apply(change: ChangeSet, by?: string): void;
  /** An edit made here, as if typed. */
  replace(change: Change): void;
  focus(): void;
  find(): void;
  /** Brings a line, counted from 0, to the top of the view. */
  show(line: number): void;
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

/** The first place in the text, after the properties shown above the page. */
const textStart = (doc: Text) => {
  const front = propsLength(doc);
  return front ? Math.min(front + 1, doc.length) : 0;
};

/** Typing, selecting all and deleting spare the properties, which are edited above the page. */
const guarded: Extension = [
  EditorState.changeFilter.of((tr) => {
    const start = textStart(tr.startState.doc);
    const free =
      tr.annotation(Arrived) ||
      tr.annotation(Whole) ||
      tr.isUserEvent("undo") ||
      tr.isUserEvent("redo");
    return !start || free ? true : [0, start];
  }),
  EditorState.transactionFilter.of((tr) => {
    const start = textStart(tr.newDoc);
    const { main } = tr.newSelection;
    if (main.anchor >= start && main.head >= start) return tr;
    const selection = { anchor: Math.max(start, main.anchor), head: Math.max(start, main.head) };
    return [tr, { selection, sequential: true }];
  }),
];

/** Code in the tints that are safe for text. */
const code = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], color: "var(--color-brand-text)" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--color-warning-text)" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "var(--color-danger-text)" },
  { tag: [tags.comment, tags.meta], color: "var(--color-text-faint)" },
]);

const searchLook = EditorView.theme({
  ".cm-panels": {
    color: "var(--color-text)",
    background: "var(--color-overlay)",
    border: "1px solid var(--color-hairline-strong)",
    borderRadius: "var(--radius-md)",
  },
  ".cm-panel.cm-search": { padding: "var(--space-2)", fontSize: "var(--font-size-sm)" },
  ".cm-panel.cm-search input, .cm-panel.cm-search button": {
    padding: "var(--space-1) var(--space-2)",
    font: "inherit",
    color: "var(--color-text)",
    background: "var(--color-panel-raised)",
    backgroundImage: "none",
    border: "1px solid var(--color-control)",
    borderRadius: "var(--radius-sm)",
  },
  ".cm-searchMatch": { background: "var(--color-highlight)" },
  ".cm-searchMatch-selected": { outline: "1px solid var(--color-brand)" },
});

export function Editor({
  ref,
  initial,
  readOnly,
  label,
  pages,
  follow,
  files,
  actions,
  upload,
  onEdit,
  onText,
  onReady,
  onCopyLink,
}: {
  ref: React.Ref<EditorHandle>;
  /** The text to start with. Later changes go through the handle. */
  initial: string;
  readOnly: boolean;
  label: string;
  pages: () => PageRow[];
  follow: Follow;
  files: Files;
  /** What the block menu can do beyond writing markdown. */
  actions: BlockActions;
  /** Keeps a file in the vault and returns its path there. */
  upload: (file: File) => Promise<string>;
  /** Every edit made here. */
  onEdit: (changes: ChangeSet) => void;
  /** The text after any change. */
  onText: (text: Text) => void;
  /** The editor can take changes from now on. */
  onReady: () => void;
  onCopyLink: (heading: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const view = useRef<EditorView | null>(null);
  const [ready, setReady] = useState<EditorView | null>(null);
  const [menu, setMenu] = useState(false);
  const latest = useRef({ pages, follow, files, actions, upload, onEdit, onText });
  latest.current = { pages, follow, files, actions, upload, onEdit, onText };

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
      preventDefault: true,
    });
    const around: Around = {
      inner: (depth, locked) => parts(depth, locked),
      read: (target) => latest.current.actions.read(target),
      watch: (path, run) => latest.current.actions.watch(path, run),
      make: (button) => latest.current.actions.make(button),
      openPage: (path) => latest.current.actions.openPage(path),
      openUrl: (address) => links.url(address),
      report: (error) => latest.current.actions.report(error),
    };
    /** What the page's editor and the small ones inside its blocks have in common. */
    const parts = (depth: number, locked: boolean): Extension => [
      markdown({
        base: markdownLanguage,
        codeLanguages: languages,
        addKeymap: false,
        completeHTMLTags: false,
      }),
      syntaxHighlighting(code),
      EditorView.lineWrapping,
      indentUnit.of("  "),
      EditorState.readOnly.of(locked),
      EditorView.editable.of(!locked),
      EditorView.contentAttributes.of({
        spellcheck: "true",
        autocapitalize: "sentences",
        autocorrect: "on",
      }),
      autocompletion({
        override: [
          blockMenu(
            () => latest.current.actions,
            () => picker.current?.click(),
          ),
          pageMenu(() => latest.current.pages()),
        ],
        icons: false,
      }),
      keymap.of([
        key("Mod-b", wrap("**")),
        key("Mod-i", wrap("*")),
        key("Mod-e", wrap("`")),
        key("Mod-Shift-s", wrap("~~")),
        key("Mod-Shift-h", wrap("==")),
        key("Mod-Shift-m", wrap("%%")),
        key("Mod-Enter", (v) => followHere(v, links)),
        ...markdownKeymap,
        indentWithTab,
        ...defaultKeymap,
      ]),
      richBlocks({ open: (target) => latest.current.files.open(target) }),
      moreBlocks(around, depth),
      livePreview,
      pasting((file) => latest.current.upload(file), report),
      linkClicks(links),
      look,
    ];
    const editor = new EditorView({
      root,
      parent: root,
      state: EditorState.create({
        doc: initial,
        extensions: [
          history(),
          drawSelection(),
          search({ top: true }),
          searchLook,
          EditorView.contentAttributes.of({ "aria-label": label }),
          placeholder(readOnly ? "This page is empty." : "Write, or press / for blocks"),
          guarded,
          keymap.of([
            key("Mod-Shift-ArrowUp", (v) => shiftBlock(v, -1)),
            key("Mod-Shift-ArrowDown", (v) => shiftBlock(v, 1)),
            key("Mod-/", () => {
              setMenu(true);
              return true;
            }),
            ...searchKeymap.map((binding) => ({ ...binding, stopPropagation: true })),
            ...historyKeymap,
          ]),
          parts(0, readOnly),
          writing,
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
    editor.dispatch({ selection: { anchor: textStart(editor.state.doc) } });
    view.current = editor;
    setReady(editor);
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
      replace: (change) =>
        view.current?.dispatch({
          changes: change,
          userEvent: "input.replace",
          annotations: Whole.of(true),
        }),
      focus: () => view.current?.focus(),
      find: () => {
        if (view.current) openSearchPanel(view.current);
      },
      show: (line) => {
        const editor = view.current;
        if (!editor) return;
        const at = editor.state.doc.line(Math.min(editor.state.doc.lines, line + 1)).from;
        editor.dispatch({ effects: EditorView.scrollIntoView(at, { y: "start", yMargin: 24 }) });
      },
    }),
    [],
  );

  return (
    <div ref={wrapper} className="editor-wrap">
      {ready && !readOnly && (
        <Handles view={ready} wrap={wrapper} open={menu} onOpen={setMenu} onCopyLink={onCopyLink} />
      )}
      <div ref={host} className="editor" data-editor />
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        aria-label="Choose pictures or files"
        onChange={(event) => {
          const chosen = [...(event.target.files ?? [])];
          event.target.value = "";
          if (view.current) insertFiles(view.current, chosen, upload).catch(report);
        }}
      />
    </div>
  );
}
