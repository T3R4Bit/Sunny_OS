/**
 * Markdown that looks like what it means while it is edited. The text stays plain markdown: marks
 * such as ** and # are only hidden, and show again where the cursor is.
 */
import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension, Range, Text } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";

const PAGE_LINK = /\[\[([^\]|#\n]+)((?:#[^\]|\n]*)?)(?:\|([^\]\n]*))?\]\]/g;
const FRONT = /^---[ \t]*\n[\s\S]*?\n---[ \t]*(?=\n|$)/;
const FRONT_LIMIT = 64_000;

const hidden = Decoration.replace({});
const mark = (name: string) => Decoration.mark({ class: name });
const STRONG = mark("cm-strong");
const EMPHASIS = mark("cm-em");
const STRUCK = mark("cm-struck");
const CODE = mark("cm-code");
const FAINT = mark("cm-faint");
const LIT = mark("cm-lit");
const LIT_TEXT = /==(?=\S)([^=\n]+?)==/g;
const line = (name: string) => Decoration.line({ class: name });
const HEADINGS = [1, 2, 3, 4, 5, 6].map((n) => line(`cm-h cm-h${n}`));
const QUOTE = line("cm-quote");
const FENCE = line("cm-fence");
const DONE = line("cm-done");
const BLANK = line("cm-blank");

class Bullet extends WidgetType {
  override eq() {
    return true;
  }
  toDOM() {
    const node = document.createElement("span");
    node.className = "cm-bullet";
    node.textContent = "•";
    return node;
  }
  override ignoreEvent() {
    return false;
  }
}

class Rule extends WidgetType {
  override eq() {
    return true;
  }
  toDOM() {
    const node = document.createElement("span");
    node.className = "cm-rule";
    return node;
  }
  override ignoreEvent() {
    return false;
  }
}

class Check extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly label: string,
  ) {
    super();
  }
  override eq(other: Check) {
    return other.checked === this.checked && other.label === this.label;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-check";
    box.checked = this.checked;
    box.disabled = view.state.readOnly;
    box.setAttribute("aria-label", this.label || "To-do");
    box.addEventListener("mousedown", (event) => event.preventDefault());
    box.addEventListener("click", (event) => {
      event.preventDefault();
      toggleCheck(view, view.posAtDOM(box));
    });
    return box;
  }
  override ignoreEvent() {
    return true;
  }
}

const BOX = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/;

/** Ticks or unticks the to-do on the line at ``pos``. Returns whether there was one. */
export function toggleCheck(view: EditorView, pos: number): boolean {
  const at = view.state.doc.lineAt(pos);
  const found = BOX.exec(at.text);
  if (!found || view.state.readOnly) return false;
  const from = at.from + found[1]!.length + 1;
  view.dispatch({
    changes: { from, to: from + 1, insert: found[2] === " " ? "x" : " " },
    userEvent: "input.toggle",
  });
  return true;
}

/** Where the property block at the top ends, or 0 without one. */
export function propsLength(doc: Text): number {
  if (doc.line(1).text.trimEnd() !== "---") return 0;
  return FRONT.exec(doc.sliceString(0, FRONT_LIMIT))?.[0].length ?? 0;
}

export const propsEnd = (state: EditorState) => propsLength(state.doc);

const IN_CODE = new Set(["InlineCode", "FencedCode", "CodeBlock", "CodeText"]);

export function inCode(state: EditorState, pos: number): boolean {
  for (let node = syntaxTree(state).resolveInner(pos, 1); node.parent; node = node.parent) {
    if (IN_CODE.has(node.name)) return true;
  }
  return false;
}

function decorate(view: EditorView): DecorationSet {
  const { state } = view;
  const { doc } = state;
  const out: Range<Decoration>[] = [];
  const ranges = view.hasFocus && !state.readOnly ? state.selection.ranges : [];
  const touched = (from: number, to: number) => ranges.some((r) => r.from <= to && r.to >= from);
  const lineTouched = (pos: number) => {
    const at = doc.lineAt(pos);
    return touched(at.from, at.to);
  };
  const eachLine = (from: number, to: number, what: Decoration) => {
    for (let pos = from; pos <= to; ) {
      const at = doc.lineAt(pos);
      out.push(what.range(at.from));
      pos = at.to + 1;
    }
  };
  const front = propsEnd(state);

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        // The property block reads as a rule and a heading in markdown. It is neither.
        if (node.from < front) return node.name === "Document" || node.to > front;
        const heading = /^ATXHeading([1-6])$/.exec(node.name);
        if (heading) {
          out.push(HEADINGS[+heading[1]! - 1]!.range(doc.lineAt(node.from).from));
          return;
        }
        switch (node.name) {
          case "HeaderMark": {
            if (node.node.parent?.name.startsWith("Setext") || lineTouched(node.from)) return;
            const end = doc.lineAt(node.from).to;
            const space = node.to < end && doc.sliceString(node.to, node.to + 1) === " " ? 1 : 0;
            out.push(hidden.range(node.from, node.to + space));
            return;
          }
          case "StrongEmphasis":
            out.push(STRONG.range(node.from, node.to));
            return;
          case "Emphasis":
            out.push(EMPHASIS.range(node.from, node.to));
            return;
          case "Strikethrough":
            out.push(STRUCK.range(node.from, node.to));
            return;
          case "InlineCode":
            out.push(CODE.range(node.from, node.to));
            return;
          case "EmphasisMark":
          case "StrikethroughMark":
          case "CodeMark": {
            const around = node.node.parent;
            if (!around || around.name === "FencedCode") return;
            if (!touched(around.from, around.to)) out.push(hidden.range(node.from, node.to));
            return;
          }
          case "Link": {
            const url = node.node.getChild("URL");
            if (!url) return;
            const href = doc.sliceString(url.from, url.to);
            out.push(
              Decoration.mark({ class: "cm-url", attributes: { "data-url": href } }).range(
                node.from,
                node.to,
              ),
            );
            if (touched(node.from, node.to)) return false;
            const marks = node.node.getChildren("LinkMark");
            if (marks.length > 1) {
              out.push(hidden.range(marks[0]!.from, marks[0]!.to));
              out.push(hidden.range(marks[1]!.from, node.to));
            }
            return false;
          }
          case "ListMark": {
            const at = doc.lineAt(node.from);
            const box = BOX.exec(at.text);
            if (box) {
              const end = at.from + box[0].length;
              if (box[2] !== " ") out.push(DONE.range(at.from));
              // Shown as a box unless the cursor is inside its marks.
              if (!ranges.some((r) => r.from < end && r.to > node.from)) {
                const label = at.text.slice(box[0].length).trim();
                out.push(
                  Decoration.replace({ widget: new Check(box[2] !== " ", label) }).range(
                    node.from,
                    end,
                  ),
                );
              }
            } else if (
              /[-*+]/.test(doc.sliceString(node.from, node.to)) &&
              !lineTouched(node.from)
            ) {
              out.push(Decoration.replace({ widget: new Bullet() }).range(node.from, node.to));
            }
            return;
          }
          case "QuoteMark":
            if (!lineTouched(node.from)) out.push(hidden.range(node.from, node.to));
            return;
          case "Blockquote":
            // Callouts and toggles have a look of their own.
            if (!/^>\s*\[!/.test(doc.lineAt(node.from).text)) eachLine(node.from, node.to, QUOTE);
            return;
          case "FencedCode":
            eachLine(node.from, node.to, FENCE);
            return;
          case "CodeInfo":
            out.push(FAINT.range(node.from, node.to));
            return;
          case "Table":
            return false;
          case "HorizontalRule":
            if (!lineTouched(node.from)) {
              out.push(Decoration.replace({ widget: new Rule() }).range(node.from, node.to));
            }
            return;
        }
      },
    });

    // Blank lines only part paragraphs in markdown, so they take less room than a line of text.
    for (let pos = Math.max(from, front); pos <= to; ) {
      const at = doc.lineAt(pos);
      if (!at.text.trim() && at.from >= front && !touched(at.from, at.to) && !inCode(state, pos)) {
        out.push(BLANK.range(at.from));
      }
      pos = at.to + 1;
    }

    const text = doc.sliceString(from, to);
    for (const found of text.matchAll(LIT_TEXT)) {
      const start = from + found.index;
      const end = start + found[0].length;
      if (start < front || inCode(state, start + 2)) continue;
      out.push(LIT.range(start, end));
      if (!touched(start, end))
        out.push(hidden.range(start, start + 2), hidden.range(end - 2, end));
    }
    for (const found of text.matchAll(PAGE_LINK)) {
      const start = from + found.index;
      const end = start + found[0].length;
      // With a ! in front it is a picture or a file, shown by the block itself.
      if (start < front || inCode(state, start + 2) || text[found.index - 1] === "!") continue;
      out.push(
        Decoration.mark({
          class: "cm-link",
          attributes: { "data-page": found[1]!.trim() },
        }).range(start, end),
      );
      if (touched(start, end)) continue;
      const shown = found[3] ? end - 2 - found[3].length : start + 2;
      out.push(hidden.range(start, shown), hidden.range(end - 2, end));
    }
  }
  return Decoration.set(out, true);
}

export const livePreview: Extension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = decorate(view);
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.selectionSet ||
        update.focusChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      ) {
        this.decorations = decorate(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

export interface Follow {
  page(target: string): void;
  url(href: string): void;
}

/** The link around a position, shown or not. */
function linkAt(state: EditorState, pos: number): { page?: string; url?: string } | null {
  const at = state.doc.lineAt(pos);
  for (const found of at.text.matchAll(PAGE_LINK)) {
    const from = at.from + found.index;
    if (from <= pos && pos <= from + found[0].length) return { page: found[1]!.trim() };
  }
  for (let node = syntaxTree(state).resolveInner(pos, -1); node.parent; node = node.parent) {
    if (node.name !== "Link") continue;
    const url = node.getChild("URL");
    return url ? { url: state.sliceDoc(url.from, url.to) } : null;
  }
  return null;
}

/** Opens the link, or ticks the to-do, where the cursor is. */
export function followHere(view: EditorView, follow: Follow): boolean {
  const pos = view.state.selection.main.head;
  const found = linkAt(view.state, pos);
  if (found?.page) follow.page(found.page);
  else if (found?.url) follow.url(found.url);
  else return toggleCheck(view, pos);
  return true;
}

/** A click on a link that shows as a link opens it. Where its marks show, it places the cursor. */
export function linkClicks(follow: Follow): Extension {
  const hit = (event: Event): HTMLElement | null => {
    const node = event.target instanceof Element ? event.target : null;
    const link = node?.closest<HTMLElement>(".cm-link, .cm-url") ?? null;
    return link && !/^\[/.test(link.textContent ?? "") ? link : null;
  };
  return EditorView.domEventHandlers({
    mousedown(event) {
      if (event.button !== 0 || !hit(event)) return false;
      event.preventDefault();
      return true;
    },
    click(event) {
      const link = hit(event);
      if (!link) return false;
      if (link.dataset.page) follow.page(link.dataset.page);
      else if (link.dataset.url) follow.url(link.dataset.url);
      return true;
    },
  });
}

/** Values come from the design tokens, which reach inside the editor's shadow root. */
export const look: Extension = EditorView.theme({
  "&": {
    color: "var(--color-text)",
    fontFamily: "var(--font-ui)",
    fontSize: "var(--page-size, var(--font-size-prose))",
  },
  "&.cm-focused": { outline: "none" },
  // Serif, mono and small text are chosen on the page, around the editor.
  ".cm-scroller": { fontFamily: "var(--page-font, inherit)", lineHeight: "var(--font-line-prose)" },
  ".cm-content": { padding: "0", caretColor: "var(--color-brand)", minHeight: "40vh" },
  ".cm-line": { padding: "var(--space-1) 2px" },
  ".cm-cursor": { borderLeftColor: "var(--color-brand)", borderLeftWidth: "2px" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
    { background: "var(--color-highlight)" },
  ".cm-placeholder": { color: "var(--color-text-faint)" },
  ".cm-h": {
    fontWeight: "var(--font-weight-strong)",
    letterSpacing: "-0.01em",
    paddingTop: "var(--space-4)",
  },
  ".cm-h1": { fontSize: "var(--font-size-xl)", lineHeight: "var(--font-line-xl)" },
  ".cm-h2": { fontSize: "var(--font-size-lg)", lineHeight: "var(--font-line-lg)" },
  ".cm-strong": { fontWeight: "var(--font-weight-strong)" },
  ".cm-em": { fontStyle: "italic" },
  ".cm-struck": { textDecoration: "line-through", color: "var(--color-text-faint)" },
  ".cm-code": {
    fontFamily: "var(--font-mono)",
    fontSize: "var(--font-size-md)",
    background: "var(--color-panel-raised)",
    borderRadius: "var(--radius-sm)",
    padding: "0 var(--space-1)",
  },
  ".cm-faint": { color: "var(--color-text-faint)" },
  ".cm-lit": { background: "var(--color-highlight)", borderRadius: "var(--radius-sm)" },
  ".cm-fence": {
    background: "var(--color-panel-raised)",
    fontFamily: "var(--font-mono)",
    fontSize: "var(--font-size-sm)",
    lineHeight: "var(--font-line-md)",
    padding: "0 var(--space-3)",
  },
  ".cm-quote": {
    color: "var(--color-text-dim)",
    borderLeft: "2px solid var(--color-hairline-strong)",
    paddingLeft: "var(--space-3)",
  },
  ".cm-link, .cm-url": {
    color: "var(--color-brand-text)",
    textDecoration: "underline",
    textUnderlineOffset: "3px",
    cursor: "pointer",
  },
  ".cm-bullet": {
    display: "inline-block",
    width: "1ch",
    color: "var(--color-text-faint)",
  },
  ".cm-rule": {
    display: "inline-block",
    width: "100%",
    verticalAlign: "middle",
    borderTop: "1px solid var(--color-hairline-strong)",
  },
  ".cm-check": {
    width: "16px",
    height: "16px",
    margin: "0 var(--space-1) 0 0",
    verticalAlign: "-3px",
    accentColor: "var(--color-brand)",
    cursor: "pointer",
  },
  ".cm-blank": { lineHeight: "var(--space-2)", padding: "0 2px" },
  ".cm-done": { color: "var(--color-text-faint)" },
  ".cm-tooltip": {
    color: "var(--color-text)",
    background: "var(--color-overlay)",
    border: "1px solid var(--color-hairline-strong)",
    borderRadius: "var(--radius-md)",
    boxShadow: "var(--elevation-float)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": {
    fontFamily: "var(--font-ui)",
    fontSize: "var(--font-size-md)",
    maxHeight: "280px",
    minWidth: "240px",
    padding: "var(--space-1)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
    display: "flex",
    justifyContent: "space-between",
    gap: "var(--space-4)",
    padding: "6px var(--space-2)",
    lineHeight: "var(--font-line-md)",
    borderRadius: "var(--radius-sm)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
    color: "var(--color-text)",
    background: "var(--color-highlight)",
  },
  ".cm-completionDetail": {
    marginLeft: "0",
    fontStyle: "normal",
    color: "var(--color-text-faint)",
  },
  ".cm-completionMatchedText": { textDecoration: "none", color: "var(--color-brand-text)" },
});
