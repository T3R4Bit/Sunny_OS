/** The editor's two menus: blocks after a slash, and pages after [[. */
import {
  type Completion,
  type CompletionContext,
  type CompletionResult,
  startCompletion,
} from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { writeColumns } from "./blocks";
import { addDays, dayOf } from "./calendar";
import { linkTo, type PageRow, parentOf, shownTitle } from "./model";
import { type Around, enterColumns } from "./more";

/** What a line starts with that a block would replace. */
const PREFIX = /^(\s*)(?:#{1,6}\s+|>\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/;

/** Turns the line into a block: its text stays, what it started with changes. */
function asLine(prefix: string) {
  return (view: EditorView, _: Completion, from: number, to: number) => {
    const line = view.state.doc.lineAt(from);
    const found = PREFIX.exec(line.text)!;
    // The slash itself may sit right after the indent, so what is replaced ends before it.
    const end = Math.min(from, line.from + found[0].length);
    const start = line.from + found[1]!.length;
    const changes = view.state.changes([
      { from: Math.min(start, end), to: end, insert: prefix },
      { from, to },
    ]);
    view.dispatch({
      changes,
      selection: { anchor: changes.mapPos(to, 1) },
      userEvent: "input.complete",
    });
  };
}

/** Puts text where the slash was, with the cursor ``back`` characters before its end. */
function asText(text: () => string, back = 0, then?: (view: EditorView) => void) {
  return (view: EditorView, _: Completion, from: number, to: number) => {
    const insert = text();
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length - back },
      userEvent: "input.complete",
    });
    then?.(view);
  };
}

const today = () => dayOf(new Date());
const TABLE = "|  |  |\n| --- | --- |\n|  |  |";
const BUTTON = "```button\nlabel: Add a to-do\nadd: - [ ] \n```";

/** Columns where the slash was, with the cursor in the first. */
function asColumns(count: number) {
  return (view: EditorView, _: Completion, from: number, to: number) => {
    const insert = `${writeColumns(Array(count).fill(""))}\n`;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
      userEvent: "input.complete",
    });
    requestAnimationFrame(() => enterColumns(view, from));
  };
}

/** What a block may need beyond writing markdown. */
export interface BlockActions extends Pick<Around, "read" | "watch" | "make" | "report"> {
  /** Makes a page inside this one, or a database, and returns its path. */
  page(database: boolean): Promise<string>;
  openPage(path: string): void;
}

/** Takes the slash away, makes the page, then writes a link to it on a line of its own. */
function asPage(actions: () => BlockActions, database: boolean) {
  return (view: EditorView, _: Completion, from: number, to: number) => {
    view.dispatch({ changes: { from, to }, userEvent: "input.complete" });
    const { page, report } = actions();
    page(database)
      .then((path) => {
        const at = view.state.selection.main.head;
        const insert = `[[${path}|${path.slice(path.lastIndexOf("/") + 1)}]]`;
        view.dispatch({
          changes: { from: at, insert },
          selection: { anchor: at + insert.length },
          userEvent: "input",
        });
      })
      .catch(report);
  };
}

const blocksFor = (actions: () => BlockActions, pick: () => void): Completion[] => [
  { label: "Heading 1", detail: "#", apply: asLine("# ") },
  { label: "Heading 2", detail: "##", apply: asLine("## ") },
  { label: "Heading 3", detail: "###", apply: asLine("### ") },
  { label: "To-do", detail: "- [ ]", apply: asLine("- [ ] ") },
  { label: "Bulleted list", detail: "-", apply: asLine("- ") },
  { label: "Numbered list", detail: "1.", apply: asLine("1. ") },
  { label: "Toggle", detail: "opens and closes", apply: asLine("> [!toggle]+ ") },
  { label: "Page", detail: "inside this one", apply: asPage(actions, false) },
  { label: "Database", detail: "table, board, calendar", apply: asPage(actions, true) },
  {
    label: "Picture or file",
    apply: (view, _, from, to) => {
      view.dispatch({ changes: { from, to }, userEvent: "input.complete" });
      pick();
    },
  },
  { label: "Callout", detail: "note, tip, warning", apply: asLine("> [!note] ") },
  { label: "Quote", detail: ">", apply: asLine("> ") },
  { label: "Plain text", apply: asLine("") },
  { label: "Link to a page", detail: "[[", apply: asText(() => "[[", 0, startCompletion) },
  { label: "Code", detail: "```", apply: asText(() => "```\n\n```", 4) },
  { label: "Table", apply: asText(() => TABLE, TABLE.length - 2) },
  { label: "Divider", detail: "---", apply: asText(() => "\n---\n") },
  { label: "2 columns", detail: "side by side", apply: asColumns(2) },
  { label: "3 columns", detail: "side by side", apply: asColumns(3) },
  {
    label: "Synced from another page",
    detail: "![[",
    apply: asText(() => "![[", 0, startCompletion),
  },
  {
    label: "Embed a site",
    detail: "YouTube, Spotify, Figma",
    apply: asText(() => "![]()", 1),
  },
  { label: "Equation", detail: "$$", apply: asText(() => "$$\n\n$$", 3) },
  { label: "Equation in the line", detail: "$ $", apply: asText(() => "$$", 1) },
  { label: "Button", detail: "adds text or a page", apply: asText(() => BUTTON, 4) },
  { label: "Comment", detail: "%% %%", apply: asText(() => "%%%%", 2) },
  { label: "Today", apply: asText(today) },
  { label: "Tomorrow", apply: asText(() => addDays(today(), 1)) },
];

export function blockMenu(actions: () => BlockActions, pick: () => void) {
  const options = blocksFor(actions, pick).map((block, i) => ({
    ...block,
    label: `/${block.label}`,
    displayLabel: block.label,
    boost: -i,
  }));
  return (context: CompletionContext): CompletionResult | null => {
    const typed = context.matchBefore(/\/[\w -]{0,20}/);
    if (!typed) return null;
    const before = context.state.sliceDoc(Math.max(0, typed.from - 1), typed.from);
    // A slash inside a word or an address is only a slash.
    if (before && !/\s/.test(before)) return null;
    return { from: typed.from, options, validFor: /^\/[\w -]{0,20}$/ };
  };
}

export function pageMenu(rows: () => PageRow[]) {
  return (context: CompletionContext): CompletionResult | null => {
    const typed = context.matchBefore(/\[\[[^\]|#\n]*/);
    if (!typed) return null;
    const all = rows();
    return {
      from: typed.from + 2,
      options: all
        .filter((row) => !row.folder_only)
        .map((row) => ({
          label: shownTitle(row),
          detail: parentOf(row.path),
          boost: row.read_only || row.event ? -1 : 0,
          apply: (view: EditorView, _: Completion, from: number, to: number) => {
            const closed = view.state.sliceDoc(to, to + 2) === "]]";
            const insert = linkTo(row, all) + (closed ? "" : "]]");
            view.dispatch({
              changes: { from, to, insert },
              selection: { anchor: from + insert.length + (closed ? 2 : 0) },
              userEvent: "input.complete",
            });
          },
        })),
      validFor: /^[^\]|#\n]*$/,
    };
  };
}
