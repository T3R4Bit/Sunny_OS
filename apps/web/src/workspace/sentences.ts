/**
 * Cuts a reply into pieces to say, while it is still being written. It only decides where a piece
 * ends; core decides how its markdown is said.
 */

/** The longest piece, and how much is said in one go once the voice has started. */
const LONGEST = 500;
const TOGETHER = 240;

interface Unit {
  start: number;
  end: number;
  /** Said instead of the text itself, for a block whose contents are not read out. */
  as?: string;
}

/** The end of a paragraph: an empty line, or a line that starts something else. */
const BREAK = /\n(?=[ \t]*(?:\n|[-*+][ \t]|\d{1,4}[.)][ \t]|#{1,6}[ \t]|>|\||`{3}|~{3}))/;
const END = /[.!?…]["'”’)\]*_`]*(?=\s)/g;
/** A full stop that ends no sentence: a list number, an initial or a common short form. */
const SHORT = /(?:^\s*\d{1,4}|\b[A-Z]|\b(?:e\.g|i\.e|etc|vs|Dr|Mr|Mrs|Ms|St|approx))\.$/;

/** A code block, which can open inside a quote or a list item. Backticks later on make it inline. */
const FENCE = /^((?:(?:>|[-*+][ \t]|\d{1,4}[.)][ \t])[ \t]*)*)(`{3,}(?![^\n]*`)|~{3,})[^\n]*/;
/** A table, in a quote or not, and the first line after it that is not one of its rows. */
const TABLE = /^(?:>[ \t]*)*\|/;
const AFTER_TABLE = /\n(?=[ \t>]*(?:\n|[^\s>|]))/;
/** The first line outside a quote. */
const AFTER_QUOTE = /\n(?=[ \t]*(?:\n|[^\s>]))/;

/** Where the code block at the start of `rest` ends, or -1 while that has not been written yet. */
function fenceEnd(rest: string, lead: string, marks: string): number {
  const quoted = lead.includes(">");
  const inside = quoted ? "[ \\t>]*" : "[ \\t]*";
  const close = new RegExp(`\\n${inside}${marks}[\`~]*[ \\t]*(?=\\n|$)`).exec(rest);
  const end = close ? close.index + close[0].length : -1;
  // The end of the quote ends its code as well.
  const out = quoted ? rest.search(AFTER_QUOTE) : -1;
  return out >= 0 && (end < 0 || out < end) ? out : end;
}

/** Where the first sentence of `text` ends, 0 when it has none, or null when it is too early to say. */
function sentenceEnd(text: string, done: boolean): number | null {
  for (const match of text.matchAll(END)) {
    const end = match.index + match[0].length;
    if (match[0].startsWith(".") && SHORT.test(text.slice(0, match.index + 1))) continue;
    const next = text.slice(end).trimStart()[0];
    if (next === undefined && !done) return null;
    // "approx. five" goes on; a new sentence starts with something else.
    if (next && match[0].startsWith(".") && /\p{Ll}/u.test(next)) continue;
    return end;
  }
  return 0;
}

/** A place to breathe in something too long to say in one go. */
function breath(text: string): number {
  const part = text.slice(0, LONGEST);
  const at = Math.max(part.lastIndexOf(", "), part.lastIndexOf("; "), part.lastIndexOf(": "));
  if (at > LONGEST / 3) return at + 1;
  const space = part.lastIndexOf(" ");
  return space > 0 ? space : LONGEST;
}

/** One sentence or block from `start`, or null while its end has not been written yet. */
function unit(text: string, start: number, done: boolean): Unit | null {
  const rest = text.slice(start);
  if (/(?:^|\n)[ \t]*$/.test(text.slice(0, start))) {
    const fence = FENCE.exec(rest);
    if (fence) {
      const end = fenceEnd(rest, fence[1]!, fence[2]!);
      if (end < 0 && !done) return null;
      return { start, end: start + (end < 0 ? rest.length : end), as: "```\n```" };
    }
    if (!done && /^(?:`{1,2}|~{1,2})$/.test(rest)) return null;
    if (TABLE.test(rest)) {
      const after = rest.search(AFTER_TABLE);
      if (after < 0 && !done) return null;
      return { start, end: start + (after < 0 ? rest.length : after), as: "| |\n| - |" };
    }
  }
  const stop = /^#{1,6}[ \t]/.test(rest) ? rest.indexOf("\n") : rest.search(BREAK);
  const part = stop < 0 ? rest : rest.slice(0, stop);
  const found = sentenceEnd(part, done || stop >= 0);
  let end: number;
  if (found) end = found;
  else if (stop >= 0 || (done && found === 0)) end = part.length;
  else if (part.length > LONGEST) end = part.length;
  else return null;
  return { start, end: start + (end > LONGEST ? breath(part) : end) };
}

/**
 * The pieces of `text` that can be said from `from` on, and where to go on next time. `done` says
 * nothing more is coming, so what is left is said as it stands.
 */
export function cut(text: string, from: number, done: boolean): { pieces: string[]; next: number } {
  const units: Unit[] = [];
  let at = from;
  for (;;) {
    at += /^\s*/.exec(text.slice(at))![0].length;
    if (at >= text.length) break;
    const next = unit(text, at, done);
    if (!next) break;
    units.push(next);
    at = next.end;
  }
  const pieces: string[] = [];
  let open: Unit | null = null;
  const close = () => {
    if (open) pieces.push(open.as ?? text.slice(open.start, open.end));
    open = null;
  };
  for (const next of units) {
    const last = open as Unit | null;
    // The very first piece stays short, so the voice starts soon.
    const alone = !last || last.as || next.as || last.start === units[0]!.start;
    if (alone || next.end - last.start > TOGETHER) {
      close();
      open = next;
    } else open = { start: last.start, end: next.end };
  }
  close();
  return { pieces, next: units.length ? units.at(-1)!.end : from };
}
