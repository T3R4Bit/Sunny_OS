/**
 * The larger blocks of a page: tables that are edited in place, pictures, callouts and toggles.
 * Each is plain markdown underneath. They come from a state field, because what spans several lines
 * may not come from a view plugin.
 */
import { syntaxTree } from "@codemirror/language";
import {
  type EditorState,
  type Extension,
  type Range,
  StateEffect,
  StateField,
} from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { readTable, writeTable } from "./blocks";
import { inCode, propsEnd } from "./live";

export interface Files {
  /** A file of the vault as an address this page can show, or an error. */
  open(target: string): Promise<{ url: string; name: string; type: string }>;
}

// ── small text inside a cell ─────────────────────────────────────────────────

const INLINE =
  /\*\*(.+?)\*\*|\*(.+?)\*|~~(.+?)~~|`(.+?)`|\[\[([^\]|#]+)[^\]|]*(?:\|([^\]]*))?\]\]|\[([^\]]+)\]\(([^)\s]+)\)/g;

/** Shows bold, links and the like without their marks. Text only: nothing is read as HTML. */
function inline(node: HTMLElement, text: string) {
  node.replaceChildren();
  let at = 0;
  const add = (tag: string, words: string, set?: (el: HTMLElement) => void) => {
    const el = document.createElement(tag);
    el.textContent = words;
    set?.(el);
    node.append(el);
  };
  for (const m of text.matchAll(INLINE)) {
    node.append(text.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1]) add("strong", m[1]);
    else if (m[2]) add("em", m[2]);
    else if (m[3]) add("s", m[3]);
    else if (m[4]) add("code", m[4]);
    else if (m[5]) {
      add("span", m[6] || m[5].slice(m[5].lastIndexOf("/") + 1), (el) => {
        el.className = "cm-link";
        el.dataset.page = m[5]!.trim();
      });
    } else if (m[7]) {
      add("span", m[7], (el) => {
        el.className = "cm-url";
        el.dataset.url = m[8]!;
      });
    }
  }
  node.append(text.slice(at));
}

// ── tables ───────────────────────────────────────────────────────────────────

class TableWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  override eq(other: TableWidget) {
    return other.text === this.text;
  }

  toDOM(view: EditorView) {
    const box = document.createElement("div");
    box.className = "cm-grid";
    this.fill(box, view);
    return box;
  }

  override updateDOM(box: HTMLElement, view: EditorView) {
    if (!box.classList.contains("cm-grid")) return false;
    // After an edit made in the grid itself it already shows this, and keeps its focus.
    if (box.dataset.text !== this.text) this.fill(box, view);
    return true;
  }

  private fill(box: HTMLElement, view: EditorView) {
    const cells = readTable(this.text);
    const width = Math.max(1, ...cells.map((row) => row.length));
    const locked = view.state.readOnly;
    box.dataset.text = this.text;
    const table = document.createElement("table");
    const focus = (row: number, column: number) => {
      const next = table.rows[row]?.cells[column];
      next?.focus();
    };
    /** Writes the grid back into the page. */
    const commit = (change: (rows: string[][]) => void) => {
      const rows = cells.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ""));
      change(rows);
      const from = view.posAtDOM(box);
      const to = from + box.dataset.text!.length;
      if (view.state.sliceDoc(from, to) !== box.dataset.text) return;
      const insert = writeTable(rows);
      if (insert === box.dataset.text) return;
      view.dispatch({ changes: { from, to, insert }, userEvent: "input" });
    };
    cells.forEach((values, r) => {
      const row = table.insertRow();
      for (let c = 0; c < width; c++) {
        const cell = document.createElement(r ? "td" : "th");
        const value = values[c] ?? "";
        inline(cell, value);
        cell.tabIndex = 0;
        if (!locked) cell.contentEditable = "true";
        cell.addEventListener("focus", () => {
          if (!locked) cell.textContent = values[c] ?? "";
          box.dataset.row = String(r);
          box.dataset.column = String(c);
        });
        cell.addEventListener("blur", () => {
          const typed = (cell.textContent ?? "").trim();
          if (typed === (values[c] ?? "")) return inline(cell, typed);
          values[c] = typed;
          inline(cell, typed);
          const insert = writeTable(cells);
          const from = view.posAtDOM(box);
          const to = from + box.dataset.text!.length;
          if (view.state.sliceDoc(from, to) !== box.dataset.text) return;
          box.dataset.text = insert;
          view.dispatch({ changes: { from, to, insert }, userEvent: "input" });
        });
        cell.addEventListener("keydown", (event) => {
          event.stopPropagation();
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
            // The browser would select the whole page, and typing would then replace it.
            event.preventDefault();
            const selection = (view.root as Document).getSelection?.() ?? getSelection();
            selection?.selectAllChildren(cell);
            return;
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            if (r + 1 < cells.length) focus(r + 1, c);
            else {
              cell.blur();
              commit((rows) => rows.push(Array(width).fill("")));
              (box.querySelector("table") as HTMLTableElement).rows[r + 1]?.cells[c]?.focus();
            }
          } else if (event.key === "Escape") {
            cell.textContent = values[c] ?? "";
            cell.blur();
            view.focus();
          }
        });
        cell.addEventListener("paste", (event) => {
          // Only words: a cell cannot hold what else a page copied from may bring.
          event.preventDefault();
          event.stopPropagation();
          const words = event.clipboardData?.getData("text/plain").replace(/\s+/g, " ") ?? "";
          const selection = (view.root as Document).getSelection?.() ?? getSelection();
          const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
          range?.deleteContents();
          range?.insertNode(document.createTextNode(words));
          range?.collapse(false);
        });
        row.append(cell);
      }
    });
    const tools = document.createElement("div");
    tools.className = "cm-grid-tools";
    const tool = (label: string, run: (rows: string[][], row: number, column: number) => void) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      // Keeps the cell's place: the buttons act on the row and column last used.
      button.addEventListener("mousedown", (event) => event.preventDefault());
      button.addEventListener("click", () => {
        const active = box.querySelector<HTMLElement>(":focus");
        active?.blur();
        const row = Number(box.dataset.row ?? cells.length - 1);
        const column = Number(box.dataset.column ?? width - 1);
        commit((rows) => run(rows, row, column));
      });
      tools.append(button);
    };
    if (!locked) {
      tool("Add row", (rows, row) => rows.splice(Math.max(1, row + 1), 0, Array(width).fill("")));
      tool("Add column", (rows, _, column) => {
        for (const row of rows) row.splice(column + 1, 0, "");
      });
      tool("Delete row", (rows, row) => rows.length > 1 && rows.splice(Math.max(1, row), 1));
      tool("Delete column", (rows, _, column) => {
        if (width > 1) for (const row of rows) row.splice(column, 1);
      });
    }
    const scroll = document.createElement("div");
    scroll.className = "cm-grid-scroll";
    scroll.append(table);
    box.replaceChildren(scroll, tools);
  }

  override ignoreEvent(event: Event) {
    // Links in cells are followed by the editor's own handlers.
    return !(
      (event.type === "mousedown" || event.type === "click") &&
      event.target instanceof Element &&
      event.target.closest(".cm-link, .cm-url") &&
      !event.target.closest(":focus")
    );
  }
}

// ── pictures and files ───────────────────────────────────────────────────────

/** A line that is one picture or file: ``![[photo.png|300]]`` or ``![words](files/photo.png)``. */
const PICTURE =
  /^\s*!(?:\[\[([^\]|#\n]+\.[A-Za-z0-9]{1,8})(?:\|([^\]\n]*))?\]\]|\[([^\]\n]*)\]\((?!https?:)([^)\s]+\.[A-Za-z0-9]{1,8})\))\s*$/;

class PictureWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly label: string,
    readonly width: number,
    readonly files: Files,
  ) {
    super();
  }
  override eq(other: PictureWidget) {
    return other.target === this.target && other.label === this.label && other.width === this.width;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("div");
    box.className = "cm-picture";
    const note = (text: string) => {
      const span = document.createElement("span");
      span.className = "cm-faint";
      span.textContent = text;
      return span;
    };
    box.append(note(`Loading ${this.target}`));
    this.files
      .open(this.target)
      .then(({ url, name, type }) => {
        if (!type.startsWith("image/")) {
          const link = document.createElement("a");
          link.className = "cm-file";
          link.href = url;
          link.download = name;
          link.textContent = `Download ${name}`;
          return box.replaceChildren(link);
        }
        const image = document.createElement("img");
        image.src = url;
        image.alt = this.label || name;
        if (this.width) image.style.width = `${this.width}px`;
        image.addEventListener("load", () => view.requestMeasure());
        box.replaceChildren(image);
        if (this.label) box.append(note(this.label));
        if (!view.state.readOnly) box.append(this.handle(view, box, image));
      })
      .catch(() =>
        box.replaceChildren(note(`${this.target} is not in the vault, or cannot be read.`)),
      );
    return box;
  }
  /** Dragging the edge sets the width, which is kept after the bar in the link. */
  private handle(view: EditorView, box: HTMLElement, image: HTMLImageElement) {
    const grip = document.createElement("span");
    grip.className = "cm-grip";
    grip.addEventListener("pointerdown", (down) => {
      down.preventDefault();
      grip.setPointerCapture(down.pointerId);
      const first = image.getBoundingClientRect().width;
      const move = (event: PointerEvent) => {
        image.style.width = `${Math.max(80, Math.round(first + event.clientX - down.clientX))}px`;
      };
      const up = () => {
        grip.removeEventListener("pointermove", move);
        grip.removeEventListener("pointerup", up);
        const line = view.state.doc.lineAt(view.posAtDOM(box));
        const width = Math.round(image.getBoundingClientRect().width);
        const found = PICTURE.exec(line.text);
        if (!found) return;
        const indent = /^\s*/.exec(line.text)![0];
        const insert = `${indent}![[${found[1] ?? found[4]}|${width}]]`;
        view.dispatch({ changes: { from: line.from, to: line.to, insert }, userEvent: "input" });
      };
      grip.addEventListener("pointermove", move);
      grip.addEventListener("pointerup", up);
    });
    return grip;
  }
  override ignoreEvent(event: Event) {
    return event.type !== "mousedown" || (event.target as Element).matches(".cm-grip, .cm-file");
  }
}

// ── callouts and toggles ─────────────────────────────────────────────────────

const CALLOUT = /^(>\s*)\[!([^\]\n]+)\]([-+]?)\s?/;
const KINDS: Record<string, string> = {
  warning: "warning",
  caution: "warning",
  danger: "danger",
  error: "danger",
  tip: "brand",
  important: "brand",
};

class Label extends WidgetType {
  constructor(readonly words: string) {
    super();
  }
  override eq(other: Label) {
    return other.words === this.words;
  }
  toDOM() {
    const node = document.createElement("span");
    node.className = "cm-callout-label";
    node.textContent = this.words;
    return node;
  }
}

const flip = StateEffect.define<number>();

/** Toggles a reader flipped on a page they cannot change, by where each begins. It is their view
 * of the page only: nothing is written. */
const flipped = StateField.define<readonly number[]>({
  create: () => [],
  update(list, tr) {
    let next = tr.docChanged ? list.map((at) => tr.changes.mapPos(at)) : list;
    for (const effect of tr.effects) {
      if (!effect.is(flip)) continue;
      const at = effect.value;
      next = next.includes(at) ? next.filter((other) => other !== at) : [...next, at];
    }
    return next;
  },
});

class Fold extends WidgetType {
  constructor(readonly open: boolean) {
    super();
  }
  override eq(other: Fold) {
    return other.open === this.open;
  }
  toDOM(view: EditorView) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cm-fold";
    button.setAttribute("aria-expanded", String(this.open));
    button.setAttribute("aria-label", this.open ? "Close" : "Open");
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => {
      const line = view.state.doc.lineAt(view.posAtDOM(button));
      const found = CALLOUT.exec(line.text);
      if (!found) return;
      if (view.state.readOnly) return view.dispatch({ effects: flip.of(line.from) });
      const at = line.from + found[1]!.length + found[2]!.length + 3;
      view.dispatch({
        changes: { from: at, to: at + found[3]!.length, insert: this.open ? "-" : "+" },
        userEvent: "input.toggle",
      });
    });
    return button;
  }
  override ignoreEvent() {
    return true;
  }
}

const line = (name: string) => Decoration.line({ class: name });
const gone = Decoration.replace({ block: true });

function build(state: EditorState, files: Files): DecorationSet {
  const out: Range<Decoration>[] = [];
  const { doc } = state;
  const front = propsEnd(state);
  const cursor = state.selection.ranges;
  // A reader has no cursor, so no marks show on a page that cannot be changed.
  const on = (from: number, to: number) =>
    !state.readOnly && cursor.some((r) => r.from <= to && r.to >= from);
  if (front) {
    // The properties are shown above the page instead.
    out.push(gone.range(0, Math.min(front, doc.length)));
  }
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.from < front) return node.name === "Document" || node.to > front;
      if (node.name === "Document") return;
      if (node.name === "Table") {
        const from = doc.lineAt(node.from).from;
        const to = doc.lineAt(node.to).to;
        const widget = new TableWidget(state.sliceDoc(from, to));
        out.push(Decoration.replace({ widget, block: true }).range(from, to));
        return false;
      }
      if (node.name === "Blockquote") {
        const first = doc.lineAt(node.from);
        const found = CALLOUT.exec(first.text);
        if (!found) return false;
        const kind = found[2]!.trim().toLowerCase();
        // Drawn by the blocks in more.ts.
        if (kind === "columns") return false;
        const toggle = kind === "toggle" || found[3] !== "";
        const last = doc.lineAt(node.to);
        const style =
          kind === "toggle" ? "cm-toggle" : `cm-callout cm-tone-${KINDS[kind] ?? "plain"}`;
        for (let n = first.number; n <= last.number; n++) {
          out.push(line(style).range(doc.line(n).from));
        }
        const start = first.from + found[1]!.length;
        const end = first.from + found[0].length;
        if (toggle) {
          const open = (found[3] !== "-") !== state.field(flipped).includes(first.from);
          out.push(Decoration.replace({ widget: new Fold(open) }).range(first.from, end));
          if (!open && last.number > first.number && !on(first.to + 1, last.to)) {
            out.push(gone.range(first.to + 1, last.to));
          }
        } else if (!on(start, end - 1)) {
          const words = kind.charAt(0).toUpperCase() + kind.slice(1);
          out.push(Decoration.replace({ widget: new Label(words) }).range(first.from, end));
        }
        return false;
      }
      return node.name !== "FencedCode" && node.name !== "CodeBlock";
    },
  });
  for (let n = 1; n <= doc.lines; n++) {
    const at = doc.line(n);
    if (at.from < front || !at.text.trimStart().startsWith("!")) continue;
    const found = PICTURE.exec(at.text);
    if (!found || inCode(state, at.from)) continue;
    const [, linked, more = "", alt = "", path] = found;
    const size = /^\d{2,4}$/.test(more) ? Number(more) : 0;
    const widget = new PictureWidget(
      (linked ?? decodeURI(path!)).trim(),
      linked ? (size ? "" : more) : alt,
      size,
      files,
    );
    // The text shows above the picture while the cursor is on it.
    out.push(
      on(at.from, at.to)
        ? Decoration.widget({ widget, block: true, side: 1 }).range(at.to)
        : Decoration.replace({ widget, block: true }).range(at.from, at.to),
    );
  }
  return Decoration.set(out, true);
}

export function richBlocks(files: Files): Extension {
  return [
    flipped,
    StateField.define<DecorationSet>({
      create: (state) => build(state, files),
      update(value, tr) {
        const parsed = syntaxTree(tr.startState) !== syntaxTree(tr.state);
        const turned = tr.effects.some((effect) => effect.is(flip));
        return tr.docChanged || tr.selection || parsed || turned ? build(tr.state, files) : value;
      },
      provide: (field) => [
        EditorView.decorations.from(field),
        EditorView.atomicRanges.of((view) => view.state.field(field)),
      ],
    }),
    EditorView.theme({
      ".cm-grid": { padding: "var(--space-2) 0" },
      ".cm-grid-scroll": { overflowX: "auto" },
      ".cm-grid table": { borderCollapse: "collapse", minWidth: "60%" },
      ".cm-grid th, .cm-grid td": {
        minWidth: "96px",
        padding: "var(--space-1) var(--space-2)",
        textAlign: "left",
        verticalAlign: "top",
        fontSize: "var(--font-size-md)",
        lineHeight: "var(--font-line-md)",
        border: "1px solid var(--color-hairline-strong)",
      },
      ".cm-grid th": {
        fontWeight: "var(--font-weight-strong)",
        background: "var(--color-panel-raised)",
      },
      ".cm-grid th:focus, .cm-grid td:focus": {
        outline: "2px solid var(--color-brand)",
        outlineOffset: "-2px",
      },
      ".cm-grid code": { fontFamily: "var(--font-mono)" },
      ".cm-grid-tools": {
        display: "flex",
        gap: "var(--space-1)",
        paddingTop: "var(--space-1)",
        opacity: "0",
      },
      ".cm-grid:hover .cm-grid-tools, .cm-grid:focus-within .cm-grid-tools": { opacity: "1" },
      ".cm-grid-tools button": {
        padding: "2px var(--space-2)",
        font: "inherit",
        fontSize: "var(--font-size-sm)",
        lineHeight: "var(--font-line-sm)",
        color: "var(--color-text-dim)",
        background: "var(--color-panel-raised)",
        border: "0",
        borderRadius: "var(--radius-sm)",
        cursor: "pointer",
      },
      ".cm-picture": {
        position: "relative",
        width: "fit-content",
        maxWidth: "100%",
        padding: "var(--space-2) 0",
      },
      ".cm-picture img": { display: "block", maxWidth: "100%", borderRadius: "var(--radius-md)" },
      ".cm-grip": {
        position: "absolute",
        top: "30%",
        bottom: "30%",
        right: "4px",
        width: "6px",
        background: "var(--color-text)",
        borderRadius: "var(--radius-sm)",
        opacity: "0",
        cursor: "ew-resize",
        touchAction: "none",
      },
      ".cm-picture:hover .cm-grip": { opacity: "0.7" },
      ".cm-file": { color: "var(--color-brand-text)" },
      ".cm-callout": {
        padding: "var(--space-1) var(--space-3)",
        background: "var(--color-panel-raised)",
        borderLeft: "3px solid var(--color-hairline-strong)",
        color: "var(--color-text)",
      },
      ".cm-tone-brand": { borderLeftColor: "var(--color-brand)" },
      ".cm-tone-warning": { borderLeftColor: "var(--color-warning)" },
      ".cm-tone-danger": { borderLeftColor: "var(--color-danger)" },
      ".cm-callout-label": {
        marginRight: "var(--space-2)",
        fontSize: "var(--font-size-sm)",
        fontWeight: "var(--font-weight-strong)",
        color: "var(--color-text-dim)",
      },
      ".cm-toggle": { border: "0", color: "var(--color-text)", paddingLeft: "var(--space-5)" },
      ".cm-fold": {
        width: "20px",
        marginLeft: "-24px",
        marginRight: "4px",
        padding: "0",
        color: "var(--color-text-dim)",
        background: "none",
        border: "0",
        cursor: "pointer",
      },
      ".cm-fold::before": {
        content: '""',
        display: "inline-block",
        width: "6px",
        height: "6px",
        borderRight: "1.5px solid currentColor",
        borderBottom: "1.5px solid currentColor",
        transform: "rotate(-45deg)",
        verticalAlign: "2px",
      },
      '.cm-fold[aria-expanded="true"]::before': { transform: "rotate(45deg)" },
    }),
  ];
}
