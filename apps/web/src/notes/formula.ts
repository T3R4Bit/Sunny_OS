/**
 * Formulas of a database, written as in Notion: ``prop("Price") * 2``,
 * ``if(prop("Done"), "Yes", "No")``, ``prop("Name").length()``. They are read and worked out here,
 * step by step: nothing is ever run as code.
 */

/** Empty is null. A date is text such as 2026-12-18 or 2026-12-18T15:00. */
export type Result = number | string | boolean | string[] | null;
export type Props = (name: string) => Result;

export class FormulaError extends Error {}

type Node =
  | { kind: "value"; value: Result }
  | { kind: "list"; items: Node[] }
  | { kind: "call"; name: string; args: Node[] };

const LONGEST = 2000;
const DEEPEST = 60;

// ── reading ──────────────────────────────────────────────────────────────────

const TOKEN =
  /\s*(?:(\d+\.?\d*|\.\d+)|"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([A-Za-z_]\w*)|(==|!=|>=|<=|&&|\|\||[-+*/%^()[\],.?:<>!]))/y;

interface Token {
  kind: "number" | "text" | "word" | "sign";
  text: string;
}

function tokens(source: string): Token[] {
  const out: Token[] = [];
  TOKEN.lastIndex = 0;
  while (source.slice(TOKEN.lastIndex).trim()) {
    const at = TOKEN.lastIndex;
    const found = TOKEN.exec(source);
    if (!found) throw new FormulaError(`Cannot read "${source.slice(at).trim().slice(0, 12)}".`);
    const [, number, double, single, word, sign] = found;
    const text = double ?? single;
    if (number !== undefined) out.push({ kind: "number", text: number });
    else if (text !== undefined) {
      out.push({ kind: "text", text: text.replace(/\\n/g, "\n").replace(/\\(.)/g, "$1") });
    } else if (word !== undefined) out.push({ kind: "word", text: word });
    else out.push({ kind: "sign", text: sign! });
  }
  return out;
}

/** How tightly each operator binds, and the function it stands for. */
const BINARY: Record<string, [number, string]> = {
  or: [2, "or"],
  "||": [2, "or"],
  and: [3, "and"],
  "&&": [3, "and"],
  "==": [4, "equal"],
  "!=": [4, "unequal"],
  ">": [5, "larger"],
  "<": [5, "smaller"],
  ">=": [5, "largerEq"],
  "<=": [5, "smallerEq"],
  "+": [6, "add"],
  "-": [6, "subtract"],
  "*": [7, "multiply"],
  "/": [7, "divide"],
  "%": [7, "mod"],
  "^": [9, "pow"],
};

export function parse(source: string): Node {
  const list = tokens(source);
  let at = 0;
  let depth = 0;
  const is = (text: string) => {
    const next = list[at];
    return !!next && next.kind !== "text" && next.text === text;
  };
  const take = (text: string) => {
    if (!is(text)) {
      const next = list[at];
      throw new FormulaError(
        `Expected "${text}"${next ? ` before "${next.text}"` : " at the end"}.`,
      );
    }
    at++;
  };
  const until = (close: string): Node[] => {
    const items: Node[] = [];
    while (!is(close)) {
      if (items.length) take(",");
      items.push(read(0));
    }
    at++;
    return items;
  };

  const first = (): Node => {
    const token = list[at++];
    if (!token) throw new FormulaError("Something is missing at the end.");
    if (token.kind === "number") return { kind: "value", value: Number(token.text) };
    if (token.kind === "text") return { kind: "value", value: token.text };
    switch (token.text) {
      case "true":
      case "false":
        return { kind: "value", value: token.text === "true" };
      case "not":
      case "!":
        return { kind: "call", name: "not", args: [read(8)] };
      case "-":
        return { kind: "call", name: "negate", args: [read(8)] };
      case "+":
        return read(8);
      case "[":
        return { kind: "list", items: until("]") };
      case "(": {
        const inside = read(0);
        take(")");
        return inside;
      }
    }
    if (token.kind === "word" && is("(")) {
      at++;
      return { kind: "call", name: token.text, args: until(")") };
    }
    throw new FormulaError(
      token.kind === "word"
        ? `${token.text} is not known. A column is written prop("${token.text}").`
        : `"${token.text}" is not expected there.`,
    );
  };

  const read = (least: number): Node => {
    if (++depth > DEEPEST) throw new FormulaError("This formula is nested too deep.");
    let left = first();
    for (;;) {
      const next = list[at];
      if (!next || next.kind === "text" || next.kind === "number") break;
      if (next.text === ".") {
        at++;
        const name = list[at++];
        if (name?.kind !== "word") throw new FormulaError('Expected a function after ".".');
        take("(");
        left = { kind: "call", name: name.text, args: [left, ...until(")")] };
        continue;
      }
      if (next.text === "?") {
        if (least > 1) break;
        at++;
        const yes = read(0);
        take(":");
        left = { kind: "call", name: "if", args: [left, yes, read(1)] };
        continue;
      }
      const [power, name] = BINARY[next.text] ?? [-1, ""];
      if (power < least || power < 0) break;
      at++;
      // 2 ^ 3 ^ 2 is 2 ^ 9; everything else goes from left to right.
      left = { kind: "call", name, args: [left, read(next.text === "^" ? power : power + 1)] };
    }
    depth--;
    return left;
  };

  if (!list.length) throw new FormulaError("The formula is empty.");
  const whole = read(0);
  if (at < list.length) throw new FormulaError(`"${list[at]!.text}" is not expected there.`);
  return whole;
}

// ── values ───────────────────────────────────────────────────────────────────

const isEmpty = (v: Result) => v === null || v === "" || (Array.isArray(v) && !v.length);
const yes = (v: Result) => (typeof v === "boolean" ? v : !isEmpty(v) && v !== 0);

export function words(value: Result): string {
  if (value === null) return "";
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "number") return String(Math.round(value * 1e10) / 1e10);
  return String(value);
}

function num(value: Result): number {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value === null || value === "") return 0;
  const found = /^\s*-?[\d,]*\.?\d+/.exec(words(value));
  if (!found) throw new FormulaError(`"${words(value).slice(0, 30)}" is not a number.`);
  return Number(found[0].replaceAll(",", ""));
}

const listOf = (value: Result): string[] =>
  Array.isArray(value) ? value : isEmpty(value) ? [] : [words(value)];

const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/;

/** A date as minutes on a clock without time zones or summer time, so every day has 24 hours. */
function minutes(value: Result): number {
  const found = DATE.exec(words(value));
  if (!found) throw new FormulaError(`"${words(value).slice(0, 30)}" is not a date.`);
  const [, year, month, day, hour = "0", minute = "0"] = found;
  return Date.UTC(+year!, +month! - 1, +day!, +hour, +minute) / 60_000;
}

const stamp = (at: number, timed: boolean) => {
  const text = new Date(at * 60_000).toISOString();
  return text.slice(0, timed ? 16 : 10);
};

const UNITS: Record<string, number> = { minute: 1, hour: 60, day: 1440, week: 10_080 };
const MONTHS: Record<string, number> = { month: 1, quarter: 3, year: 12 };

function unit(value: Result): string {
  const name = words(value).toLowerCase().replace(/s$/, "");
  if (!(name in UNITS) && !(name in MONTHS)) {
    throw new FormulaError(`"${words(value)}" is not a unit. Use "days", "months" or the like.`);
  }
  return name;
}

function shift(date: Result, count: number, by: string): string {
  const at = minutes(date);
  const timed = words(date).length > 10;
  if (by in UNITS) return stamp(at + count * UNITS[by]!, timed || UNITS[by]! < 1440);
  const day = new Date(at * 60_000);
  const month = day.getUTCMonth() + count * MONTHS[by]!;
  const last = new Date(Date.UTC(day.getUTCFullYear(), month + 1, 0)).getUTCDate();
  // A month after January 31 is the last day of February.
  day.setUTCMonth(month, Math.min(day.getUTCDate(), last));
  return stamp(day.getTime() / 60_000, timed);
}

/** Whole units from ``b`` to ``a``, below zero when ``a`` is earlier. */
function between(a: Result, b: Result, by: string): number {
  const [one, two] = [minutes(a), minutes(b)];
  if (by in UNITS) return Math.trunc((one - two) / UNITS[by]!);
  const [x, y] = [new Date(one * 60_000), new Date(two * 60_000)];
  const months = (x.getUTCFullYear() - y.getUTCFullYear()) * 12 + x.getUTCMonth() - y.getUTCMonth();
  const reached = minutes(shift(stamp(two, true), months, "month"));
  const whole = months - (months > 0 && reached > one ? 1 : months < 0 && reached < one ? -1 : 0);
  return Math.trunc(whole / MONTHS[by]!);
}

const part = (name: Intl.DateTimeFormatOptions, at: number) =>
  new Intl.DateTimeFormat("en-US", { ...name, timeZone: "UTC" }).format(at * 60_000);

/** The date patterns Notion uses, such as "MMM D, YYYY". */
function pattern(date: Result, form: string): string {
  const at = minutes(date);
  const day = new Date(at * 60_000);
  const two = (n: number) => String(n).padStart(2, "0");
  const hour = day.getUTCHours();
  const known = new Map<string, () => string>([
    ["YYYY", () => String(day.getUTCFullYear())],
    ["YY", () => two(day.getUTCFullYear() % 100)],
    ["MMMM", () => part({ month: "long" }, at)],
    ["MMM", () => part({ month: "short" }, at)],
    ["MM", () => two(day.getUTCMonth() + 1)],
    ["M", () => String(day.getUTCMonth() + 1)],
    ["DD", () => two(day.getUTCDate())],
    ["D", () => String(day.getUTCDate())],
    ["dddd", () => part({ weekday: "long" }, at)],
    ["ddd", () => part({ weekday: "short" }, at)],
    ["HH", () => two(hour)],
    ["H", () => String(hour)],
    ["hh", () => two(hour % 12 || 12)],
    ["h", () => String(hour % 12 || 12)],
    ["mm", () => two(day.getUTCMinutes())],
    ["A", () => (hour < 12 ? "AM" : "PM")],
    ["a", () => (hour < 12 ? "am" : "pm")],
  ]);
  return form.replace(
    /\[([^\]]*)\]|YYYY|YY|M{1,4}|D{1,2}|d{3,4}|H{1,2}|h{1,2}|mm|A|a/g,
    (m, kept) => (kept !== undefined ? kept : (known.get(m)?.() ?? m)),
  );
}

// ── functions ────────────────────────────────────────────────────────────────

function same(a: Result, b: Result): boolean {
  if (isEmpty(a) || isEmpty(b)) return isEmpty(a) === isEmpty(b);
  if (typeof a === "number" || typeof b === "number") {
    try {
      return num(a) === num(b);
    } catch {
      return false;
    }
  }
  return words(a) === words(b);
}

function order(a: Result, b: Result): number {
  const dates = DATE.test(words(a)) && DATE.test(words(b));
  if (dates) return minutes(a) - minutes(b);
  return num(a) - num(b);
}

const numbers = (args: Result[]) =>
  args
    .flatMap((a) => (Array.isArray(a) ? a : [a]))
    .filter((a) => !isEmpty(a))
    .map(num);

const place = (value: Result, size: number) => {
  const at = Math.trunc(num(value));
  return at < 0 ? Math.max(0, size + at) : Math.min(at, size);
};

type Work = (...args: Result[]) => Result;
const now = () => {
  const at = new Date();
  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

/** Each function with the fewest and the most arguments it takes. */
const WORK: Record<string, [number, number, Work]> = {
  add: [
    2,
    2,
    (a = null, b = null) => {
      const text = (v: Result) => typeof v === "string" || Array.isArray(v);
      return text(a) || text(b) ? words(a) + words(b) : num(a) + num(b);
    },
  ],
  subtract: [2, 2, (a = null, b = null) => num(a) - num(b)],
  multiply: [2, 2, (a = null, b = null) => num(a) * num(b)],
  divide: [2, 2, (a = null, b = null) => (num(b) === 0 ? null : num(a) / num(b))],
  mod: [2, 2, (a = null, b = null) => (num(b) === 0 ? null : num(a) % num(b))],
  pow: [2, 2, (a = null, b = null) => num(a) ** num(b)],
  negate: [1, 1, (a = null) => -num(a)],
  not: [1, 1, (a = null) => !yes(a)],
  equal: [2, 2, (a = null, b = null) => same(a, b)],
  unequal: [2, 2, (a = null, b = null) => !same(a, b)],
  larger: [2, 2, (a = null, b = null) => !isEmpty(a) && !isEmpty(b) && order(a, b) > 0],
  smaller: [2, 2, (a = null, b = null) => !isEmpty(a) && !isEmpty(b) && order(a, b) < 0],
  largerEq: [2, 2, (a = null, b = null) => !isEmpty(a) && !isEmpty(b) && order(a, b) >= 0],
  smallerEq: [2, 2, (a = null, b = null) => !isEmpty(a) && !isEmpty(b) && order(a, b) <= 0],
  empty: [1, 1, (a = null) => isEmpty(a) || a === 0 || a === false],
  length: [1, 1, (a = null) => (Array.isArray(a) ? a.length : [...words(a)].length)],
  concat: [1, 20, (...a) => a.map(words).join("")],
  join: [1, 2, (a = null, b = null) => listOf(a).join(b === null ? ", " : words(b))],
  split: [
    2,
    2,
    (a = null, b = null) =>
      words(a)
        .split(words(b))
        .map((x) => x.trim()),
  ],
  contains: [
    2,
    2,
    (a = null, b = null) =>
      Array.isArray(a)
        ? a.includes(words(b))
        : words(a).toLowerCase().includes(words(b).toLowerCase()),
  ],
  replace: [3, 3, (a = null, b = null, c = null) => words(a).replace(words(b), () => words(c))],
  replaceAll: [
    3,
    3,
    (a = null, b = null, c = null) =>
      isEmpty(b) ? words(a) : words(a).replaceAll(words(b), () => words(c)),
  ],
  lower: [1, 1, (a = null) => words(a).toLowerCase()],
  upper: [1, 1, (a = null) => words(a).toUpperCase()],
  trim: [1, 1, (a = null) => words(a).trim()],
  repeat: [
    2,
    2,
    (a = null, b = null) => words(a).repeat(Math.max(0, Math.min(Math.trunc(num(b)), LONGEST))),
  ],
  substring: [
    2,
    3,
    (a = null, b = null, c = null) => {
      const text = [...words(a)];
      const to = c === null ? text.length : place(c, text.length);
      return text.slice(place(b, text.length), to).join("");
    },
  ],
  at: [2, 2, (a = null, b = null) => listOf(a).at(Math.trunc(num(b))) ?? null],
  first: [1, 1, (a = null) => listOf(a)[0] ?? null],
  last: [1, 1, (a = null) => listOf(a).at(-1) ?? null],
  format: [1, 1, (a = null) => words(a)],
  toNumber: [
    1,
    1,
    (a = null) => (isEmpty(a) ? null : DATE.test(words(a)) ? minutes(a) * 60_000 : num(a)),
  ],
  round: [
    1,
    2,
    (a = null, b = null) => {
      const scale = 10 ** Math.max(-10, Math.min(10, Math.trunc(num(b))));
      return Math.round((num(a) + Number.EPSILON) * scale) / scale;
    },
  ],
  floor: [1, 1, (a = null) => Math.floor(num(a))],
  ceil: [1, 1, (a = null) => Math.ceil(num(a))],
  abs: [1, 1, (a = null) => Math.abs(num(a))],
  sqrt: [1, 1, (a = null) => (num(a) < 0 ? null : Math.sqrt(num(a)))],
  sign: [1, 1, (a = null) => Math.sign(num(a))],
  min: [1, 50, (...a) => (numbers(a).length ? Math.min(...numbers(a)) : null)],
  max: [1, 50, (...a) => (numbers(a).length ? Math.max(...numbers(a)) : null)],
  sum: [1, 50, (...a) => numbers(a).reduce((x, y) => x + y, 0)],
  mean: [
    1,
    50,
    (...a) =>
      numbers(a).length ? numbers(a).reduce((x, y) => x + y, 0) / numbers(a).length : null,
  ],
  now: [0, 0, now],
  today: [0, 0, () => now().slice(0, 10)],
  dateAdd: [
    3,
    3,
    (a = null, b = null, c = null) => (isEmpty(a) ? null : shift(a, num(b), unit(c))),
  ],
  dateSubtract: [
    3,
    3,
    (a = null, b = null, c = null) => (isEmpty(a) ? null : shift(a, -num(b), unit(c))),
  ],
  dateBetween: [
    3,
    3,
    (a = null, b = null, c = null) => (isEmpty(a) || isEmpty(b) ? null : between(a, b, unit(c))),
  ],
  formatDate: [2, 2, (a = null, b = null) => (isEmpty(a) ? null : pattern(a, words(b)))],
  year: [1, 1, (a = null) => (isEmpty(a) ? null : +pattern(a, "YYYY"))],
  month: [1, 1, (a = null) => (isEmpty(a) ? null : +pattern(a, "M"))],
  date: [1, 1, (a = null) => (isEmpty(a) ? null : +pattern(a, "D"))],
  day: [1, 1, (a = null) => (isEmpty(a) ? null : new Date(minutes(a) * 60_000).getUTCDay() || 7)],
  hour: [1, 1, (a = null) => (isEmpty(a) ? null : +pattern(a, "H"))],
};

/** Every function a formula may use, for the help under the field. */
export const FUNCTIONS = ["if", "ifs", "and", "or", ...Object.keys(WORK)].filter(
  (name) => !["add", "subtract", "multiply", "divide", "negate", "equal", "unequal"].includes(name),
);

export function evaluate(node: Node, props: Props): Result {
  if (node.kind === "value") return node.value;
  if (node.kind === "list") return node.items.flatMap((item) => listOf(evaluate(item, props)));
  const { name, args } = node;
  const arg = (i: number) => {
    const found = args[i];
    if (!found) throw new FormulaError(`${name} needs more between its brackets.`);
    return evaluate(found, props);
  };
  // These look only at what they need, so the branch not taken cannot fail.
  switch (name) {
    case "prop": {
      const named = args[0];
      if (named?.kind !== "value" || typeof named.value !== "string") {
        throw new FormulaError('A column is written prop("Name").');
      }
      return props(named.value);
    }
    case "if":
      return yes(arg(0)) ? arg(1) : args.length > 2 ? arg(2) : null;
    case "ifs":
      for (let i = 0; i + 1 < args.length; i += 2) if (yes(arg(i))) return arg(i + 1);
      return args.length % 2 ? arg(args.length - 1) : null;
    case "and":
      return args.every((_, i) => yes(arg(i)));
    case "or":
      return args.some((_, i) => yes(arg(i)));
  }
  const [least, most, work] = Object.hasOwn(WORK, name) ? WORK[name]! : [0, -1, () => null];
  if (most < 0) throw new FormulaError(`There is no function called ${name}.`);
  if (args.length < least || args.length > most) {
    const count = least === most ? `${least}` : `${least} to ${most}`;
    throw new FormulaError(`${name} takes ${count} between its brackets.`);
  }
  const found = work(...args.map((_, i) => arg(i)));
  // Minus zero is zero to a person.
  if (typeof found === "number") return Number.isFinite(found) ? found + 0 : null;
  return typeof found === "string" ? found.slice(0, LONGEST) : found;
}
