/**
 * Blocks that draw something other than their text: columns side by side, another page shown in this
 * one, players of other sites, equations, buttons and comments. Each is plain markdown underneath,
 * and shows it where the cursor is. Columns are small editors of their own, so they are typed in
 * where they stand.
 */
import { redo, undo } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import {
  Annotation,
  type EditorState,
  type Extension,
  Facet,
  type Range,
  StateField,
} from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, WidgetType } from "@codemirror/view";
import { type ButtonBlock, readButton, readColumns, sectionOf, writeColumns } from "./blocks";
import { addDays, dayOf } from "./calendar";
import { inCode, propsEnd } from "./live";
import { difference } from "./model";
import { hostOf, siteOf } from "./sites";

export interface ShownPage {
  path: string;
  title: string;
  text: string;
}

/** What these blocks need from the page around them. */
export interface Around {
  /** What a small editor inside a block is made of. */
  inner(depth: number, readOnly: boolean): Extension;
  /** A page by the name a link gives it, or null when there is none. */
  read(target: string): Promise<ShownPage | null>;
  /** Runs when a page has changed. Returns a way to stop. */
  watch(path: string, run: () => void): () => void;
  /** Makes the page a button asks for and opens it. */
  make(button: ButtonBlock): Promise<void>;
  openPage(path: string): void;
  openUrl(address: string): void;
  report(error: unknown): void;
}

interface Place {
  around: Around;
  /** How many blocks this editor is inside of. */
  depth: number;
}
const place = Facet.define<Place, Place | undefined>({ combine: (all) => all[0] });

/** A page in a page in a page is far enough. This also ends a page that shows itself. */
const DEEPEST = 2;

function node(tag: string, name: string, text = ""): HTMLElement {
  const made = document.createElement(tag);
  made.className = name;
  if (text) made.textContent = text;
  return made;
}

function button(text: string, run: () => void, name = "cm-tool"): HTMLButtonElement {
  const made = node("button", name, text) as HTMLButtonElement;
  made.type = "button";
  // The editor keeps its cursor: a button is not a place in the text.
  made.addEventListener("mousedown", (event) => event.preventDefault());
  made.addEventListener("click", run);
  return made;
}

// ── columns ──────────────────────────────────────────────────────────────────

/** Marks text that came from the page into a column, so it is not written back. */
const Given = Annotation.define<boolean>();

class Columns extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  override eq(other: Columns) {
    return other.text === this.text;
  }

  toDOM(view: EditorView) {
    const box = node("div", "cm-columns");
    this.fill(box, view);
    return box;
  }

  override updateDOM(box: HTMLElement, view: EditorView) {
    if (!box.classList.contains("cm-columns")) return false;
    // After typing in a column it already shows this, and keeps its cursor.
    if (box.dataset.text === this.text) return true;
    const parts = readColumns(this.text);
    const editors = editorsIn.get(box) ?? [];
    if (parts.length !== editors.length) {
      this.fill(box, view);
      return true;
    }
    box.dataset.text = this.text;
    parts.forEach((part, i) => {
      const change = difference(editors[i]!.state.doc.toString(), part);
      if (change) editors[i]!.dispatch({ changes: change, annotations: Given.of(true) });
    });
    return true;
  }

  override destroy(box: HTMLElement) {
    for (const editor of editorsIn.get(box) ?? []) editor.destroy();
  }

  private fill(box: HTMLElement, view: EditorView) {
    this.destroy(box);
    const { around, depth } = view.state.facet(place)!;
    const locked = view.state.readOnly;
    box.dataset.text = this.text;
    const commit = (parts: string[]) => {
      const from = view.posAtDOM(box);
      const to = from + box.dataset.text!.length;
      if (view.state.sliceDoc(from, to) !== box.dataset.text) return;
      const insert = writeColumns(parts);
      if (insert === box.dataset.text) return;
      const typed = parts.length === editors.length;
      if (typed) box.dataset.text = insert;
      view.dispatch({ changes: { from, to, insert }, userEvent: "input" });
    };
    const texts = () => editors.map((editor) => editor.state.doc.toString());
    const row = node("div", "cm-columns-row");
    let last = 0;
    const editors = readColumns(this.text).map((part, i) => {
      const cell = node("div", "cm-column");
      row.append(cell);
      const editor = new EditorView({
        doc: part,
        parent: cell,
        root: view.root as ShadowRoot,
        extensions: [
          EditorView.contentAttributes.of({
            "aria-label": `Column ${i + 1}`,
            style: "min-height: 0",
          }),
          keymap.of([
            // One history for the page, whichever part was typed in.
            { key: "Mod-z", run: () => undo(view), preventDefault: true, stopPropagation: true },
            { key: "Mod-y", run: () => redo(view), preventDefault: true, stopPropagation: true },
            {
              key: "Mod-Shift-z",
              run: () => redo(view),
              preventDefault: true,
              stopPropagation: true,
            },
          ]),
          around.inner(depth + 1, locked),
          EditorView.updateListener.of((update) => {
            if (update.focusChanged && update.view.hasFocus) last = i;
            if (!update.docChanged || update.transactions.some((tr) => tr.annotation(Given)))
              return;
            commit(texts());
          }),
        ],
      });
      return editor;
    });
    editorsIn.set(box, editors);
    const tools = node("div", "cm-tools");
    if (!locked) {
      if (editors.length < 5) tools.append(button("Add column", () => commit([...texts(), ""])));
      if (editors.length > 1) {
        tools.append(
          button("Delete column", () => commit(texts().filter((_, i) => i !== last))),
          button("Back to one", () => {
            const from = view.posAtDOM(box);
            const to = from + box.dataset.text!.length;
            const insert = texts()
              .map((text) => text.trim())
              .filter(Boolean)
              .join("\n\n");
            view.dispatch({ changes: { from, to, insert }, userEvent: "input" });
          }),
        );
      }
    }
    box.replaceChildren(row, tools);
  }

  override ignoreEvent() {
    return true;
  }
}
const editorsIn = new WeakMap<HTMLElement, EditorView[]>();

/** Puts the cursor in the first column of the block that begins at ``from``. */
export function enterColumns(view: EditorView, from: number) {
  const boxes = [...view.contentDOM.querySelectorAll<HTMLElement>(".cm-columns")];
  const box = boxes.find((b) => view.posAtDOM(b) === from);
  if (box) editorsIn.get(box)?.[0]?.focus();
}

// ── another page, shown here ─────────────────────────────────────────────────

class Page extends WidgetType {
  constructor(
    readonly target: string,
    readonly heading: string,
  ) {
    super();
  }
  override eq(other: Page) {
    return other.target === this.target && other.heading === this.heading;
  }

  toDOM(view: EditorView) {
    const { around, depth } = view.state.facet(place)!;
    const box = node("section", "cm-embed");
    const name = this.heading ? `${this.target}, ${this.heading}` : this.target;
    box.setAttribute("aria-label", name);
    const head = node("div", "cm-embed-head");
    const body = node("div", "cm-embed-body");
    box.append(head, body);
    const open = button(name, () => undefined, "cm-embed-name");
    head.append(open);
    let editor: EditorView | null = null;
    let stop: (() => void) | null = null;
    let live = true;
    const say = (text: string) => {
      editor?.destroy();
      editor = null;
      body.replaceChildren(node("span", "cm-faint", text));
    };
    const load = async () => {
      const page = await around.read(this.target);
      if (!live) return;
      if (!page) return say(`There is no page called ${this.target}.`);
      stop ??= around.watch(page.path, () => void load().catch(around.report));
      open.onclick = () => around.openPage(page.path);
      open.textContent = this.heading ? `${page.title}, ${this.heading}` : page.title;
      const text = sectionOf(page.text, this.heading);
      if (text === null) return say(`${page.title} has no heading called ${this.heading}.`);
      if (depth >= DEEPEST) return say("Open it to read on.");
      const change = editor && difference(editor.state.doc.toString(), text);
      if (editor) {
        if (change) editor.dispatch({ changes: change });
      } else {
        body.replaceChildren();
        editor = new EditorView({
          doc: text,
          parent: body,
          root: view.root as ShadowRoot,
          extensions: [
            EditorView.contentAttributes.of({ "aria-label": name, style: "min-height: 0" }),
            around.inner(depth + 1, true),
          ],
        });
      }
      view.requestMeasure();
    };
    say("Loading");
    load().catch(() => live && say(`${this.target} cannot be read now.`));
    if (!view.state.readOnly) head.append(change(view, box));
    stops.set(box, () => {
      live = false;
      stop?.();
      editor?.destroy();
    });
    return box;
  }

  override destroy(box: HTMLElement) {
    stops.get(box)?.();
  }
  override ignoreEvent() {
    return true;
  }
}
const stops = new WeakMap<HTMLElement, () => void>();

/** A way to the text of a block whose own clicks do something else. */
function change(view: EditorView, box: HTMLElement) {
  return button("Change", () => {
    view.dispatch({ selection: { anchor: view.posAtDOM(box) } });
    view.focus();
  });
}

// ── other sites ──────────────────────────────────────────────────────────────

class Frame extends WidgetType {
  constructor(
    readonly address: string,
    readonly label: string,
  ) {
    super();
  }
  override eq(other: Frame) {
    return other.address === this.address && other.label === this.label;
  }

  toDOM(view: EditorView) {
    const { around } = view.state.facet(place)!;
    const box = node("div", "cm-site");
    const site = siteOf(this.address);
    const head = node("div", "cm-embed-head");
    const name = this.label || (site ? site.name : hostOf(this.address));
    head.append(
      button(name, () => around.openUrl(this.address), "cm-embed-name"),
      node("span", "cm-faint", hostOf(this.address)),
    );
    if (!view.state.readOnly) head.append(change(view, box));
    box.append(head);
    if (site) {
      // Nothing is asked of the other site until this is pressed.
      const show = button(`Show from ${site.name}`, () => {
        const frame = document.createElement("iframe");
        frame.title = name;
        frame.allow = "fullscreen; encrypted-media; picture-in-picture";
        frame.setAttribute(
          "sandbox",
          "allow-scripts allow-same-origin allow-popups allow-presentation",
        );
        // Players refuse to start without knowing which site they are on. Never the page's path.
        frame.referrerPolicy = "strict-origin";
        if (site.height > 2) frame.style.height = `${site.height}px`;
        else frame.style.aspectRatio = String(1 / site.height);
        frame.src = site.src;
        show.replaceWith(frame);
        view.requestMeasure();
      });
      show.classList.add("cm-site-show");
      box.append(show);
    }
    return box;
  }
  override ignoreEvent() {
    return true;
  }
}

// ── equations ────────────────────────────────────────────────────────────────

const katex = () => import("katex").then((found) => found.default);

class Equation extends WidgetType {
  constructor(
    readonly tex: string,
    readonly block: boolean,
  ) {
    super();
  }
  override eq(other: Equation) {
    return other.tex === this.tex && other.block === this.block;
  }
  toDOM(view: EditorView) {
    const box = node(this.block ? "div" : "span", "cm-math", this.tex);
    if (this.block) box.classList.add("cm-math-block");
    katex()
      .then((found) => {
        try {
          // MathML, which browsers draw themselves: no extra fonts, styles or HTML.
          found.render(this.tex, box, {
            output: "mathml",
            displayMode: this.block,
            throwOnError: true,
            trust: false,
            maxExpand: 200,
          });
        } catch (error) {
          box.classList.add("cm-math-wrong");
          box.textContent = this.tex;
          box.title = error instanceof Error ? error.message : "";
        }
        view.requestMeasure();
      })
      .catch(() => undefined);
    return box;
  }
  override ignoreEvent() {
    return false;
  }
}

// ── buttons ──────────────────────────────────────────────────────────────────

class Press extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  override eq(other: Press) {
    return other.text === this.text;
  }
  toDOM(view: EditorView) {
    const { around } = view.state.facet(place)!;
    const box = node("div", "cm-press");
    const asked = readButton(this.text);
    const made = button(
      asked.label,
      () => {
        if (asked.add !== undefined) {
          const line = view.state.doc.lineAt(view.posAtDOM(box) + this.text.length);
          const today = dayOf(new Date());
          const text = asked.add
            .replaceAll("{today}", today)
            .replaceAll("{tomorrow}", addDays(today, 1));
          // Under the button, above what it added before.
          view.dispatch({
            changes: { from: line.to, insert: `\n${text}` },
            selection: { anchor: line.to + 1 + text.length },
            userEvent: "input",
            scrollIntoView: true,
          });
          view.focus();
          return;
        }
        made.disabled = true;
        around
          .make(asked)
          .catch(around.report)
          .finally(() => {
            made.disabled = false;
          });
      },
      "cm-press-button",
    );
    made.disabled = view.state.readOnly || (asked.add === undefined && asked.page === undefined);
    box.append(made);
    if (asked.add === undefined && asked.page === undefined) {
      box.append(node("span", "cm-faint", "Say what it does with a line add: or page:"));
    }
    if (!view.state.readOnly) box.append(change(view, box));
    return box;
  }
  override ignoreEvent() {
    return true;
  }
}

// ── finding them ─────────────────────────────────────────────────────────────

const EMBED = /^!\[\[([^\]|#\n]+)(?:#([^\]|\n]+))?(?:\|[^\]\n]*)?\]\]\s*$/;
const FILE = /\.[A-Za-z0-9]{1,8}$/;
const ADDRESS = /^!\[([^\]\n]*)\]\((https?:\/\/[^)\s]+)\)\s*$/;
// As in Pandoc, so that prices such as $5 and $10 stay prices.
const INLINE = /(?<![\\$\w])\$(?=\S)([^$\n]+?)(?<=[^\s\\])\$(?![\d$\w])/g;
const COMMENT = /%%(?=\S)([^%\n]+?)%%/g;

const hidden = Decoration.replace({});
const NOTE = Decoration.mark({ class: "cm-comment" });

function build(state: EditorState): DecorationSet {
  const out: Range<Decoration>[] = [];
  const { doc } = state;
  const front = propsEnd(state);
  const on = (from: number, to: number) =>
    !state.readOnly && state.selection.ranges.some((r) => r.from <= to && r.to >= from);
  /** The block drawn in place of its text, or under it while the cursor is there. */
  const block = (from: number, to: number, widget: WidgetType, under = true) => {
    if (!on(from, to)) out.push(Decoration.replace({ widget, block: true }).range(from, to));
    else if (under) out.push(Decoration.widget({ widget, block: true, side: 1 }).range(to));
  };

  syntaxTree(state).iterate({
    enter: (found) => {
      if (found.name === "Document") return;
      if (found.from < front) return found.to > front;
      if (found.name === "Blockquote") {
        const from = doc.lineAt(found.from).from;
        if (/^>\s*\[!columns\]/i.test(doc.lineAt(from).text)) {
          const to = doc.lineAt(found.to).to;
          const widget = new Columns(state.sliceDoc(from, to));
          out.push(Decoration.replace({ widget, block: true }).range(from, to));
        }
        return false;
      }
      if (found.name === "FencedCode") {
        const line = doc.lineAt(found.from);
        const to = doc.lineAt(found.to).to;
        // Without its closing line it is still being typed.
        if (/^```button\s*$/.test(line.text) && /\n```\s*$/.test(state.sliceDoc(line.from, to))) {
          block(line.from, to, new Press(state.sliceDoc(line.from, to)), false);
        }
        return false;
      }
      return !/^(Table|CodeBlock|Paragraph)$/.test(found.name);
    },
  });

  for (let n = doc.lineAt(Math.min(front, doc.length)).number; n <= doc.lines; n++) {
    const line = doc.line(n);
    const { text, from, to } = line;
    if (from < front || !/[$%!]/.test(text)) continue;
    if (text.startsWith("!") && !inCode(state, from)) {
      const page = EMBED.exec(text);
      const site = page ? null : ADDRESS.exec(text);
      if (page && !FILE.test(page[1]!.trim())) {
        block(from, to, new Page(page[1]!.trim(), page[2]?.trim() ?? ""));
        continue;
      }
      if (site) {
        block(from, to, new Frame(site[2]!, site[1]!.trim()));
        continue;
      }
    }
    if (text.startsWith("$$") && !inCode(state, from)) {
      const whole = /^\$\$(.+)\$\$\s*$/.exec(text);
      if (whole) {
        block(from, to, new Equation(whole[1]!.trim(), true));
        continue;
      }
      if (text.trim() === "$$") {
        let last = n + 1;
        while (last <= doc.lines && doc.line(last).text.trim() !== "$$") last++;
        if (last > doc.lines) continue;
        const tex = state.sliceDoc(to + 1, Math.max(to + 1, doc.line(last).from - 1)).trim();
        if (tex) block(from, doc.line(last).to, new Equation(tex, true));
        n = last;
        continue;
      }
    }
    for (const found of text.matchAll(INLINE)) {
      const start = from + found.index;
      const end = start + found[0].length;
      if (on(start, end) || inCode(state, start + 1)) continue;
      const widget = new Equation(found[1]!, false);
      out.push(Decoration.replace({ widget }).range(start, end));
    }
    for (const found of text.matchAll(COMMENT)) {
      const start = from + found.index;
      const end = start + found[0].length;
      if (inCode(state, start + 1)) continue;
      out.push(NOTE.range(start, end));
      if (!on(start, end)) out.push(hidden.range(start, start + 2), hidden.range(end - 2, end));
    }
  }
  return Decoration.set(out, true);
}

export function moreBlocks(around: Around, depth = 0): Extension {
  return [
    place.of({ around, depth }),
    StateField.define<DecorationSet>({
      create: build,
      update(value, tr) {
        const parsed = syntaxTree(tr.startState) !== syntaxTree(tr.state);
        return tr.docChanged || tr.selection || parsed ? build(tr.state) : value;
      },
      provide: (field) => [
        EditorView.decorations.from(field),
        // Columns are typed in where they stand, so the cursor steps over them whole.
        EditorView.atomicRanges.of((view) => view.state.field(field)),
      ],
    }),
    EditorView.theme({
      ".cm-columns": { padding: "var(--space-2) 0" },
      ".cm-columns-row": { display: "flex", flexWrap: "wrap", gap: "var(--space-5)" },
      // Below this width a column goes under the one before it, as on a phone.
      ".cm-column": { flex: "1 1 200px", minWidth: "0" },
      ".cm-tools": { display: "flex", gap: "var(--space-1)", opacity: "0" },
      ".cm-columns:hover > .cm-tools, .cm-columns:focus-within > .cm-tools": { opacity: "1" },
      ".cm-tool": {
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
      ".cm-embed, .cm-site": {
        margin: "var(--space-2) 0",
        padding: "var(--space-2) var(--space-3)",
        border: "1px solid var(--color-hairline)",
        borderRadius: "var(--radius-md)",
      },
      ".cm-embed-head": {
        display: "flex",
        alignItems: "center",
        gap: "var(--space-2)",
        fontSize: "var(--font-size-sm)",
      },
      ".cm-embed-head .cm-tool": { marginLeft: "auto" },
      ".cm-embed-name": {
        padding: "0",
        font: "inherit",
        textAlign: "left",
        color: "var(--color-brand-text)",
        background: "none",
        border: "0",
        cursor: "pointer",
      },
      ".cm-site iframe": {
        display: "block",
        width: "100%",
        marginTop: "var(--space-2)",
        border: "0",
        borderRadius: "var(--radius-sm)",
      },
      ".cm-site-show": { marginTop: "var(--space-2)" },
      ".cm-math-block": {
        padding: "var(--space-2) 0",
        textAlign: "center",
        overflowX: "auto",
        cursor: "text",
      },
      ".cm-math-wrong": {
        fontFamily: "var(--font-mono)",
        fontSize: "var(--font-size-md)",
        color: "var(--color-danger-text)",
      },
      ".cm-press": {
        display: "flex",
        alignItems: "center",
        gap: "var(--space-2)",
        padding: "var(--space-1) 0",
      },
      ".cm-press .cm-tool": { opacity: "0" },
      ".cm-press:hover .cm-tool, .cm-press .cm-tool:focus-visible": { opacity: "1" },
      ".cm-press-button": {
        minHeight: "var(--control-md)",
        padding: "0 var(--space-3)",
        font: "inherit",
        fontSize: "var(--font-size-md)",
        color: "var(--color-text)",
        background: "var(--color-panel-raised)",
        border: "1px solid var(--color-control)",
        borderRadius: "var(--radius-md)",
        cursor: "pointer",
      },
      ".cm-press-button:disabled": { color: "var(--color-text-faint)", cursor: "default" },
      ".cm-comment": {
        padding: "0 var(--space-1)",
        fontSize: "var(--font-size-sm)",
        color: "var(--color-text-dim)",
        background: "var(--color-panel-raised)",
        borderLeft: "2px solid var(--color-brand)",
        borderRadius: "var(--radius-sm)",
      },
    }),
  ];
}
