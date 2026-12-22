/** Rules for recipes that need no browser: what a recipe needs from the shop. */

/** The most the shopping list takes in one request. */
const SEND_LIMIT = 500;
const ITEM_LIMIT = 80;

const HEADING = /^#{1,6}\s+(.*?)\s*#*\s*$/;
const ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;

/** A line of a list as plain words: no links, emphasis or code marks. */
function plain(line: string): string {
  return line
    .replace(
      /!?\[\[([^\]|]*)\|?([^\]]*)\]\]/g,
      (_, target: string, shown: string) => shown || target,
    )
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** What to buy: the part before a comma, since "2 cloves garlic, smashed" buys garlic. */
const toBuy = (line: string) => plain(line).split(",")[0]!.trim().slice(0, ITEM_LIMIT);

/**
 * The items under a heading called Ingredients. A recipe brought in from Notion may have them in a
 * property instead, one per line, so that is read when the page has no such heading.
 */
export function ingredientsOf(text: string, property = ""): string[] {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => /^ingredients?:?$/i.test(HEADING.exec(line)?.[1] ?? ""));
  let found: string[] = [];
  if (start >= 0) {
    for (const line of lines.slice(start + 1)) {
      if (HEADING.test(line)) break;
      const item = ITEM.exec(line);
      if (item) found.push(toBuy(item[1]!));
    }
  } else {
    found = property.split(/\n|<br\s*\/?>/i).map((line) => toBuy(ITEM.exec(line)?.[1] ?? line));
  }
  const seen = new Set<string>();
  return found.filter((item) => {
    const key = item.toLowerCase();
    if (!item || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Items in groups that each fit one request to the shopping list, one per line. */
export function inSends(items: string[]): string[] {
  const out: string[] = [];
  let now = "";
  for (const item of items) {
    const next = now ? `${now}\n${item}` : item;
    if (next.length > SEND_LIMIT && now) {
      out.push(now);
      now = item;
    } else {
      now = next;
    }
  }
  if (now) out.push(now);
  return out;
}
