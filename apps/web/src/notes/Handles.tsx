/**
 * The handle beside each block: add one under it, drag it somewhere else, or open a menu to copy,
 * delete or turn it into another kind. With a keyboard, Ctrl Shift Up and Down move the block and
 * Ctrl / opens the menu.
 */
import type { EditorView } from "@codemirror/view";
import { Button } from "@sunny-os/ui";
import { type PointerEvent, type RefObject, useEffect, useRef, useState } from "react";
import {
  type BlockKind,
  blockAt,
  blocks,
  duplicateBlock,
  kindOf,
  moveBlock,
  removeBlock,
  type Span,
  turnInto,
} from "./blocks";
import { propsEnd } from "./live";
import { difference } from "./model";

const KINDS: [BlockKind, string][] = [
  ["text", "Text"],
  ["h1", "Heading 1"],
  ["h2", "Heading 2"],
  ["h3", "Heading 3"],
  ["todo", "To-do"],
  ["bullet", "Bulleted list"],
  ["number", "Numbered list"],
  ["toggle", "Toggle"],
  ["quote", "Quote"],
  ["callout", "Callout"],
  ["code", "Code"],
];

const linesOf = (view: EditorView) => view.state.doc.toString().split("\n");
/** The first line that belongs to the page's text, after its properties. */
const firstLine = (view: EditorView) => {
  const end = propsEnd(view.state);
  return end ? view.state.doc.lineAt(end).number : 0;
};

/** Puts changed lines back as one edit, with the cursor on a line of them. */
export function putLines(view: EditorView, lines: string[], cursorLine?: number) {
  const change = difference(view.state.doc.toString(), lines.join("\n"));
  if (!change) return;
  view.dispatch({ changes: change, userEvent: "move" });
  if (cursorLine !== undefined) {
    const at = view.state.doc.line(Math.min(view.state.doc.lines, cursorLine + 1));
    view.dispatch({ selection: { anchor: at.to }, scrollIntoView: true });
  }
}

const blockHere = (view: EditorView, lines: string[]): Span | null =>
  blockAt(lines, view.state.doc.lineAt(view.state.selection.main.head).number - 1);

/** Moves the block at the cursor over the one above or below it. */
export function shiftBlock(view: EditorView, by: -1 | 1): boolean {
  const lines = linesOf(view);
  const here = blockHere(view, lines);
  if (!here || view.state.readOnly) return false;
  const all = blocks(lines).filter((b) => b.from >= firstLine(view));
  const at = all.findIndex((b) => b.from === here.from);
  const other = all[at + by];
  if (at < 0 || !other) return true;
  const words = lines[here.from]!;
  const next = moveBlock(lines, here, by < 0 ? other.from : other.to + 1);
  // The same words may be on the page twice, so the nearest match is the one that moved.
  let found = -1;
  next.forEach((line, i) => {
    if (line !== words) return;
    if (found < 0 || Math.abs(i - other.from) < Math.abs(found - other.from)) found = i;
  });
  putLines(view, next, found);
  return true;
}

interface Place extends Span {
  top: number;
}

export function Handles({
  view,
  wrap,
  open,
  onOpen,
  onCopyLink,
}: {
  view: EditorView;
  wrap: RefObject<HTMLDivElement | null>;
  /** The menu, opened from the keyboard. */
  open: boolean;
  onOpen: (open: boolean) => void;
  onCopyLink: (heading: string) => void;
}) {
  const [place, setPlace] = useState<Place | null>(null);
  const [drop, setDrop] = useState<{ before: number; top: number } | null>(null);
  const dragging = useRef<{ span: Span; x: number; y: number; moved: boolean } | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  /** Opened with the handle, so it is about that block and not the one at the cursor. */
  const byHandle = useRef(false);

  /** The handle's place beside a block, measured from the top of the wrapper. */
  const placed = (span: Span): Place => {
    const line = view.state.doc.line(span.from + 1);
    const top = view.lineBlockAt(line.from).top + view.documentTop;
    return { ...span, top: top - wrap.current!.getBoundingClientRect().top };
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: follows the pointer over one editor
  useEffect(() => {
    const node = wrap.current!;
    let last = -1;
    const over = (event: globalThis.PointerEvent) => {
      if (dragging.current || open || event.pointerType === "touch") return;
      const left = view.contentDOM.getBoundingClientRect().left;
      const pos = view.posAtCoords({ x: left + 4, y: event.clientY }, false);
      const line = view.state.doc.lineAt(pos).number - 1;
      if (line === last) return;
      last = line;
      const span = line >= firstLine(view) ? blockAt(linesOf(view), line) : null;
      setPlace(span && placed(span));
    };
    const out = () => {
      last = -1;
      if (!dragging.current && !open) setPlace(null);
    };
    node.addEventListener("pointermove", over);
    node.addEventListener("pointerleave", out);
    return () => {
      node.removeEventListener("pointermove", over);
      node.removeEventListener("pointerleave", out);
    };
  }, [view, open]);

  // From the keyboard, the menu opens at the cursor's block.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it opens
  useEffect(() => {
    if (!open) {
      byHandle.current = false;
      return;
    }
    if (!byHandle.current) {
      byHandle.current = true;
      const span = blockHere(view, linesOf(view));
      if (!span) return onOpen(false);
      setPlace(placed(span));
    }
    menu.current?.querySelector("button")?.focus();
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      if (event.type === "pointerdown" && menu.current?.contains(event.target as Node)) return;
      event.preventDefault();
      onOpen(false);
      if (event.type === "keydown") view.focus();
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", close);
    };
  }, [open, place === null]);

  if (!place) return null;
  const run = (work: (lines: string[], span: Span) => string[], cursor = place.from) => {
    onOpen(false);
    setPlace(null);
    putLines(view, work(linesOf(view), place), cursor);
    view.focus();
  };

  const start = (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragging.current = { span: place, x: event.clientX, y: event.clientY, moved: false };
  };
  const drag = (event: PointerEvent) => {
    const now = dragging.current;
    if (!now) return;
    if (!now.moved && Math.hypot(event.clientX - now.x, event.clientY - now.y) < 5) return;
    now.moved = true;
    const lines = linesOf(view);
    let best: { before: number; top: number; far: number } | null = null;
    const base = wrap.current!.getBoundingClientRect().top;
    for (const b of blocks(lines)) {
      if (b.from < firstLine(view)) continue;
      const top = view.lineBlockAt(view.state.doc.line(b.from + 1).from).top + view.documentTop;
      const end = view.lineBlockAt(view.state.doc.line(b.to + 1).from).bottom + view.documentTop;
      for (const [before, y] of [
        [b.from, top],
        [b.to + 1, end],
      ] as const) {
        const far = Math.abs(event.clientY - y);
        if (!best || far < best.far) best = { before, top: y - base, far };
      }
    }
    setDrop(best);
  };
  const end = () => {
    const now = dragging.current;
    dragging.current = null;
    if (now?.moved && drop) {
      putLines(view, moveBlock(linesOf(view), now.span, drop.before));
      setPlace(null);
    } else if (now && !now.moved) {
      byHandle.current = true;
      onOpen(!open);
    }
    setDrop(null);
  };

  const lines = linesOf(view);
  const kind = kindOf(lines, place);
  const heading = /^#{1,3}\s+(.+)$/.exec(lines[place.from] ?? "")?.[1];
  return (
    <>
      <div className="handles" style={{ top: place.top }}>
        <button
          type="button"
          aria-label="Add a block under this one"
          onClick={() => {
            const at = view.state.doc.line(place.to + 1).to;
            const list = kind === "bullet" || kind === "todo" || kind === "number";
            const insert = list ? "\n/" : "\n\n/";
            view.dispatch({
              changes: { from: at, insert },
              selection: { anchor: at + insert.length },
              userEvent: "input.type",
              scrollIntoView: true,
            });
            view.focus();
            setPlace(null);
          }}
        >
          +
        </button>
        <button
          type="button"
          className="handle-grip"
          aria-label="Move this block, or open its menu"
          aria-haspopup="menu"
          aria-expanded={open}
          onPointerDown={start}
          onPointerMove={drag}
          onPointerUp={end}
          onPointerCancel={() => {
            dragging.current = null;
            setDrop(null);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            byHandle.current = true;
            onOpen(true);
          }}
        />
      </div>
      {drop && <div className="drop-line" style={{ top: drop.top }} />}
      {open && (
        <div ref={menu} className="block-menu" style={{ top: place.top + 28 }} role="menu">
          <Button tone="ghost" size="sm" role="menuitem" onClick={() => run(duplicateBlock)}>
            Duplicate
          </Button>
          {heading && (
            <Button
              tone="ghost"
              size="sm"
              role="menuitem"
              onClick={() => {
                onOpen(false);
                onCopyLink(heading);
              }}
            >
              Copy link to heading
            </Button>
          )}
          <Button
            tone="danger"
            size="sm"
            role="menuitem"
            onClick={() => run(removeBlock, Math.max(0, place.from - 1))}
          >
            Delete
          </Button>
          <span className="label">Turn into</span>
          {KINDS.filter(([k]) => k !== kind).map(([k, label]) => (
            <Button
              key={k}
              tone="ghost"
              size="sm"
              role="menuitem"
              onClick={() => run((all, span) => turnInto(all, span, k))}
            >
              {label}
            </Button>
          ))}
        </div>
      )}
    </>
  );
}
