/**
 * Shows what an assistant writes as it lands: the words appear one after another behind a cursor
 * with its name, then stay lit for a moment. The text itself is in the page at once. Only its
 * showing takes time, so typing, saving and merging are never held up by it.
 */
import { type ChangeSet, type Extension, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";

interface Passage {
  /** What was written. */
  from: number;
  to: number;
  /** How far it has been shown. */
  shown: number;
  by: string;
}

/** The longest an edit may take to appear, however long it is. */
const LONGEST_MS = 4_000;
const CHARS_PER_MS = 0.35;
const FRESH_MS = 2_500;
const STEP_MS = 40;

const begin = StateEffect.define<Passage[]>();
const advance = StateEffect.define<number>();
const finish = StateEffect.define<null>();

class NameTag extends WidgetType {
  constructor(readonly by: string) {
    super();
  }
  override eq(other: NameTag) {
    return other.by === this.by;
  }
  toDOM() {
    const node = document.createElement("span");
    node.className = "cm-writer";
    const label = document.createElement("span");
    label.textContent = this.by;
    node.append(label);
    return node;
  }
}

const hidden = Decoration.replace({});
const fresh = Decoration.mark({ class: "cm-fresh" });

/** The end of the word at ``at``, so words never appear letter by letter. */
function wordEnd(view: EditorView, at: number, limit: number): number {
  const ahead = view.state.sliceDoc(at, Math.min(limit, at + 40));
  const found = /\s/.exec(ahead);
  return found ? at + found.index + 1 : Math.min(limit, at + ahead.length);
}

const passages = StateField.define<Passage[]>({
  create: () => [],
  update(list, tr) {
    let next = list;
    if (tr.docChanged && next.length) {
      next = next
        .map((p) => ({
          ...p,
          from: tr.changes.mapPos(p.from, -1),
          to: tr.changes.mapPos(p.to, 1),
          shown: tr.changes.mapPos(p.shown, 1),
        }))
        .filter((p) => p.to > p.from);
    }
    for (const effect of tr.effects) {
      if (effect.is(finish)) next = [];
      // A new edit shows the one before it in full.
      if (effect.is(begin)) next = [...next.map((p) => ({ ...p, shown: p.to })), ...effect.value];
      if (effect.is(advance)) {
        next = next.map((p) => (p.shown < p.to ? { ...p, shown: effect.value } : p));
      }
    }
    return next;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (list): DecorationSet => {
      const out = [];
      for (const p of list) {
        if (p.shown > p.from) out.push(fresh.range(p.from, p.shown));
        if (p.shown < p.to) {
          out.push(
            Decoration.widget({ widget: new NameTag(p.by), side: -1 }).range(p.shown),
            hidden.range(p.shown, p.to),
          );
        }
      }
      return Decoration.set(out, true);
    }),
});

/** Moves the showing along, a few words at a time. */
const pace = ViewPlugin.fromClass(
  class {
    timer: ReturnType<typeof setTimeout> | undefined;
    constructor(readonly view: EditorView) {}
    update(update: ViewUpdate) {
      if (update.transactions.some((tr) => tr.effects.some((e) => e.is(begin)))) this.next();
    }
    next() {
      clearTimeout(this.timer);
      const list = this.view.state.field(passages);
      const current = list.find((p) => p.shown < p.to);
      if (!current) {
        if (list.length) this.timer = setTimeout(() => this.send(finish.of(null)), FRESH_MS);
        return;
      }
      const length = current.to - current.from;
      const speed = Math.max(CHARS_PER_MS, length / LONGEST_MS);
      this.timer = setTimeout(() => {
        const at = this.view.state.field(passages).find((p) => p.shown < p.to);
        if (at) {
          const aim = Math.min(at.to, at.shown + Math.ceil(speed * STEP_MS));
          this.send(advance.of(wordEnd(this.view, aim, at.to)));
          this.follow(at);
        }
        this.next();
      }, STEP_MS);
    }
    send(effect: StateEffect<unknown>) {
      this.view.dispatch({ effects: effect });
    }
    /** Keeps the writing in sight, unless the owner is writing too. */
    follow(passage: Passage) {
      if (this.view.hasFocus) return;
      const now = this.view.state.field(passages).find((p) => p.to === passage.to);
      const tag = this.view.contentDOM.querySelector(".cm-writer");
      if (now && tag) tag.scrollIntoView({ block: "nearest" });
    }
    destroy() {
      clearTimeout(this.timer);
    }
  },
);

/** The effects that show a change from an assistant being written, to send along with it. */
export function showWriting(change: ChangeSet, by: string): StateEffect<unknown>[] {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return [];
  const list: Passage[] = [];
  change.iterChanges((_fromA, _toA, from, to, inserted) => {
    // Line breaks at the ends show at once, so what follows does not slide up and down again.
    const text = inserted.toString();
    const start = from + /^\n*/.exec(text)![0].length;
    const end = to - /\n*$/.exec(text)![0].length;
    if (end > start) list.push({ from: start, to: end, shown: start, by });
  });
  return list.length ? [begin.of(list)] : [];
}

export const writing: Extension = [
  passages,
  pace,
  EditorView.theme({
    ".cm-fresh": { background: "var(--color-highlight)" },
    ".cm-writer": {
      position: "relative",
      borderLeft: "2px solid var(--color-brand)",
      marginLeft: "1px",
    },
    ".cm-writer > span": {
      position: "absolute",
      bottom: "100%",
      left: "-2px",
      zIndex: "5",
      padding: "0 var(--space-1)",
      fontSize: "var(--font-size-xs)",
      lineHeight: "var(--font-line-xs)",
      fontWeight: "var(--font-weight-medium)",
      whiteSpace: "nowrap",
      color: "var(--color-on-accent)",
      background: "var(--color-brand)",
      borderRadius: "var(--radius-sm)",
    },
  }),
];
