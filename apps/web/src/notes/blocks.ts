/**
 * A page as blocks, the way its owner sees it: a paragraph, a heading, one list item with what is
 * under it, a quote, a table. These rules work on lines of markdown alone.
 */

export interface Span {
  /** First and last line, counted from 0. */
  from: number;
  to: number;
}

export type BlockKind =
  | "text"
  | "h1"
  | "h2"
  | "h3"
  | "todo"
  | "bullet"
  | "number"
  | "quote"
  | "callout"
  | "toggle"
  | "code";

const FENCE = /^\s*(```|~~~|\$\$(?=\s*$))/;
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+/;
const QUOTE = /^\s*>/;
const HEADING = /^#{1,6}\s/;
const TABLE = /^\s*\|/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const CALLOUT = /^>\s*\[!([^\]]+)\]([-+]?)\s?/;
const BOX = /^\[[ xX]\]\s+/;

const blank = (line: string | undefined) => !line?.trim();
const indentOf = (line: string) => /^\s*/.exec(line)![0].length;

/** Every block of a page. Blank lines belong to none. */
export function blocks(lines: string[]): Span[] {
  const out: Span[] = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!;
    if (blank(line)) {
      i++;
      continue;
    }
    let end = i;
    const fence = FENCE.exec(line);
    const item = ITEM.exec(line);
    const on = (test: (next: string) => boolean) => {
      while (end + 1 < lines.length && test(lines[end + 1]!)) end++;
    };
    if (fence) {
      on((next) => !next.trim().startsWith(fence[1]!));
      end = Math.min(end + 1, lines.length - 1);
    } else if (HEADING.test(line) || RULE.test(line)) {
      // One line.
    } else if (item) {
      // What is indented under an item goes with it, across single blank lines.
      const depth = item[1]!.length;
      while (end + 1 < lines.length) {
        const next = blank(lines[end + 1]) ? end + 2 : end + 1;
        if (next >= lines.length || blank(lines[next]) || indentOf(lines[next]!) <= depth) break;
        end = next;
      }
    } else if (QUOTE.test(line)) {
      on((next) => QUOTE.test(next));
    } else if (TABLE.test(line)) {
      on((next) => TABLE.test(next));
    } else {
      on(
        (next) =>
          !blank(next) &&
          ![FENCE, HEADING, ITEM, QUOTE, TABLE, RULE].some((start) => start.test(next)),
      );
    }
    out.push({ from: i, to: end });
    i = end + 1;
  }
  return out;
}

export const blockAt = (lines: string[], line: number): Span | null =>
  blocks(lines).find((b) => b.from <= line && line <= b.to) ?? null;

/** Two list items sit together; any other two blocks need a blank line between them. */
const together = (above: string, below: string) =>
  (ITEM.test(above) || /^\s+\S/.test(above)) && ITEM.test(below);

/** The lines with a block taken out and the gap it leaves closed. */
function without(lines: string[], span: Span): string[] {
  const above = lines.slice(0, span.from);
  const below = lines.slice(span.to + 1);
  while (above.length && below.length && blank(above.at(-1)) && blank(below[0])) below.shift();
  if (!above.some((l) => !blank(l))) while (below.length && blank(below[0])) below.shift();
  if (!below.some((l) => !blank(l))) {
    // It was the last block: the page ends as it did, with or without a line break.
    while (above.length && blank(above.at(-1))) above.pop();
    return blank(lines.at(-1)) ? [...above, ""] : above;
  }
  return [...above, ...below];
}

/** The lines with a block put in front of line ``at``, parted from its neighbours as needed. */
function within(lines: string[], at: number, block: string[]): string[] {
  const above = lines.slice(0, at);
  const below = lines.slice(at);
  while (above.length && blank(above.at(-1))) above.pop();
  while (below.length > 1 && blank(below[0])) below.shift();
  const gap = (a: string | undefined, b: string | undefined) =>
    blank(a) || blank(b) || together(a!, b!) ? [] : [""];
  const last = above.at(-1);
  return [...above, ...gap(last, block[0]), ...block, ...gap(block.at(-1), below[0]), ...below];
}

/** Moves a block in front of line ``before``; the number of lines puts it last. */
export function moveBlock(lines: string[], span: Span, before: number): string[] {
  if (before >= span.from && before <= span.to + 1) return lines;
  const block = lines.slice(span.from, span.to + 1);
  // Mark the place first, since taking the block out moves the lines under it.
  const mark = "\u0000";
  const marked = [...lines.slice(0, before), mark, ...lines.slice(before)];
  const shift = before <= span.from ? 1 : 0;
  const rest = without(marked, { from: span.from + shift, to: span.to + shift });
  const at = rest.indexOf(mark);
  return within([...rest.slice(0, at), ...rest.slice(at + 1)], at, block);
}

export const duplicateBlock = (lines: string[], span: Span): string[] =>
  within(lines, span.to + 1, lines.slice(span.from, span.to + 1));

export const removeBlock = without;

/** What a block is now, for the menu. */
export function kindOf(lines: string[], span: Span): BlockKind {
  const first = lines[span.from] ?? "";
  if (FENCE.test(first)) return "code";
  const heading = /^(#{1,3})\s/.exec(first);
  if (heading) return `h${heading[1]!.length}` as BlockKind;
  const callout = CALLOUT.exec(first);
  if (callout) return callout[1]!.toLowerCase() === "toggle" ? "toggle" : "callout";
  if (QUOTE.test(first)) return "quote";
  const item = ITEM.exec(first);
  if (!item) return "text";
  if (BOX.test(first.slice(item[0].length))) return "todo";
  return /\d/.test(item[2]!) ? "number" : "bullet";
}

/** A block's own words, without what makes it one kind or another. */
function plain(lines: string[]): string[] {
  if (FENCE.test(lines[0]!)) return lines.slice(1, -1);
  return lines.map((line, i) => {
    let text = line;
    if (i === 0) text = text.replace(CALLOUT, "");
    text = text.replace(/^\s*>\s?/, "");
    if (i === 0)
      text = text
        .replace(/^#{1,6}\s+/, "")
        .replace(ITEM, "")
        .replace(BOX, "");
    return text;
  });
}

/** The block as another kind. Its words stay, and so does what is nested under a list item. */
export function turnInto(lines: string[], span: Span, kind: BlockKind): string[] {
  const block = lines.slice(span.from, span.to + 1);
  const words = plain(block);
  const indent = ITEM.exec(block[0]!)?.[1] ?? "";
  const first = (mark: string) => [mark + words[0], ...words.slice(1)];
  const quoted = (head: string) => [
    `> ${head}${words[0]}`.trimEnd(),
    ...words.slice(1).map((w) => `> ${w}`.trimEnd()),
  ];
  const made: Record<BlockKind, () => string[]> = {
    text: () => words,
    h1: () => first("# "),
    h2: () => first("## "),
    h3: () => first("### "),
    todo: () => first(`${indent}- [ ] `),
    bullet: () => first(`${indent}- `),
    number: () => first(`${indent}1. `),
    quote: () => quoted(""),
    callout: () => quoted("[!note] "),
    toggle: () => quoted("[!toggle]+ "),
    code: () => ["```", ...words, "```"],
  };
  return [...lines.slice(0, span.from), ...made[kind](), ...lines.slice(span.to + 1)];
}

// ── tables ───────────────────────────────────────────────────────────────────

/** A markdown table's cells. The line of dashes is left out. */
export function readTable(text: string): string[][] {
  return text
    .split("\n")
    .filter((line, i) => line.trim() && !(i === 1 && /^[\s|:-]+$/.test(line)))
    .map((line) =>
      line
        .trim()
        .replace(/^\||(?<!\\)\|$/g, "")
        .split(/(?<!\\)\|/)
        .map((cell) => cell.trim().replaceAll("\\|", "|")),
    );
}

export function writeTable(cells: string[][]): string {
  const width = Math.max(1, ...cells.map((row) => row.length));
  const row = (values: string[]) =>
    `| ${Array.from({ length: width }, (_, i) =>
      (values[i] ?? "").replace(/\s*\n\s*/g, " ").replaceAll("|", "\\|"),
    ).join(" | ")} |`;
  const [head = [], ...rest] = cells;
  return [row(head), row(Array(width).fill("---")), ...rest.map(row)].join("\n");
}

// ── columns, sections and buttons ────────────────────────────────────────────

/** The texts of a columns block: a quote whose columns are parted by a line of three stars. */
export function readColumns(text: string): string[] {
  const parts: string[][] = [[]];
  for (const line of text.split("\n").slice(1)) {
    const words = line.replace(/^\s*> ?/, "");
    if (/^\*\*\*\s*$/.test(words)) parts.push([]);
    else parts.at(-1)!.push(words);
  }
  return parts.map((lines) => lines.join("\n"));
}

export const writeColumns = (parts: string[]): string =>
  ["[!columns]", ...parts.join("\n***\n").split("\n")].map((l) => `> ${l}`.trimEnd()).join("\n");

/** A page's text without its properties, or only what is under one heading. */
export function sectionOf(text: string, heading = ""): string | null {
  const body = text.replace(/^---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/, "");
  if (!heading) return body.trim();
  const lines = body.split("\n");
  const all = outline(lines);
  const at = all.findIndex((h) => h.text.toLowerCase() === heading.trim().toLowerCase());
  if (at < 0) return null;
  const next = all.slice(at + 1).find((h) => h.level <= all[at]!.level);
  return lines
    .slice(all[at]!.line + 1, next?.line)
    .join("\n")
    .trim();
}

export interface ButtonBlock {
  label: string;
  /** Text to put under the button. */
  add?: string;
  /** The folder a new page goes in; empty for the top. */
  page?: string;
  template?: string;
  title?: string;
}

/** What a ``button`` block asks for: one "name: value" on each line. */
export function readButton(text: string): ButtonBlock {
  const said = new Map<string, string>();
  for (const line of text.split("\n").slice(1, -1)) {
    const found = /^\s*(\w+):\s?(.*)$/.exec(line);
    if (found) said.set(found[1]!.toLowerCase(), found[2]!);
  }
  const out: ButtonBlock = { label: said.get("label")?.trim() || "Button" };
  if (said.has("add")) out.add = said.get("add")!.replaceAll("\\n", "\n");
  if (said.has("page")) out.page = said.get("page")!.trim();
  for (const name of ["template", "title"] as const) {
    const value = said.get(name)?.trim();
    if (value) out[name] = value;
  }
  return out;
}

// ── outline and counts ───────────────────────────────────────────────────────

export interface Heading {
  text: string;
  level: number;
  /** Counted from 0. */
  line: number;
}

export function outline(lines: string[]): Heading[] {
  const out: Heading[] = [];
  let fenced = false;
  lines.forEach((line, i) => {
    if (FENCE.test(line)) fenced = !fenced;
    const found = fenced ? null : /^(#{1,3})\s+(.+?)\s*#*$/.exec(line);
    if (found) {
      const text = found[2]!.replace(/[*_`~]|\[\[|\]\]/g, "");
      out.push({ text, level: found[1]!.length, line: i });
    }
  });
  return out;
}

/** Words in a text. Languages written without spaces count by character. */
export function countWords(text: string): number {
  const body = text.replace(/^---\n[\s\S]*?\n---\n/, "");
  const wide = body.match(/[\u3040-\u30ff\u3400-\u9fff]/g)?.length ?? 0;
  return (
    wide +
    (body
      .replace(/[\u3040-\u30ff\u3400-\u9fff]/g, " ")
      .match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0)
  );
}
