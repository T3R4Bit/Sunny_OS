/** Cells that are worked out rather than typed: formulas, and rollups of the pages a row names. */
import type { Schemas } from "@sunny-os/api";
import { asNumber, asText, type Column, type Info, NAME, type Row, type Value } from "./database";
import { evaluate, FormulaError, parse, type Result, words } from "./formula";
import { nameOf } from "./model";

export type Related = Schemas["DatabaseData"]["related"];

export const SHOWS: { value: NonNullable<Column["show"]>; label: string }[] = [
  { value: "list", label: "All of them" },
  { value: "count", label: "How many" },
  { value: "sum", label: "Sum" },
  { value: "average", label: "Average" },
  { value: "least", label: "Least" },
  { value: "most", label: "Most" },
  { value: "ticked", label: "Percent ticked or done" },
];

/** What a cell shows when its formula cannot be worked out. The column's settings say why. */
export const WRONG = "Error";

const DAY = /^\d{4}-\d{2}-\d{2}/;
const DONE = /^(true|done|completed?|yes)$/i;
const neat = (n: number) => String(Math.round(n * 100) / 100);

const many = (value: Value | undefined): string[] =>
  (Array.isArray(value) ? value : [value ?? ""]).filter(Boolean);

export function rollup(row: Row, column: Column, related: Related): Value {
  const pages = many(row.props[column.relation ?? ""]);
  if (column.show === "count") return String(pages.length);
  const held = pages.map((name): Value | undefined => {
    const page = related?.[name];
    if (!column.target || column.target === NAME) return page?.title ?? nameOf(name);
    return page?.props[column.target];
  });
  if (column.show === "ticked") {
    const done = held.filter((v) => DONE.test(asText(v))).length;
    return pages.length ? `${Math.round((done / pages.length) * 100)}%` : "";
  }
  const all = held.flatMap(many);
  if (!column.show || column.show === "list") return [...new Set(all)];
  const { show } = column;
  if ((show === "least" || show === "most") && all.length && all.every((v) => DAY.test(v))) {
    const days = [...all].sort();
    return (show === "least" ? days[0] : days.at(-1)) ?? "";
  }
  const numbers = all.map(asNumber).filter((n) => n !== null);
  if (!numbers.length) return "";
  if (show === "least") return neat(Math.min(...numbers));
  if (show === "most") return neat(Math.max(...numbers));
  const sum = numbers.reduce((a, b) => a + b, 0);
  return neat(show === "sum" ? sum : sum / numbers.length);
}

function localStamp(iso: string): string | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** A typed cell as a formula sees it: numbers as numbers, ticks as true or false. */
function typed(row: Row, column: Column): Result {
  const value = row.props[column.name];
  switch (column.kind) {
    case "created":
      return localStamp(row.created_at);
    case "edited":
      return localStamp(row.updated_at);
    case "number":
      return asNumber(value);
    case "checkbox":
      return asText(value).toLowerCase() === "true";
    case "multi":
      return Array.isArray(value) ? value : many(value?.split(",").map((v) => v.trim()));
    case "page":
      return many(value).map(nameOf);
    default:
      return asText(value) || null;
  }
}

function fromRollup(value: Value, column: Column): Result {
  if (Array.isArray(value)) return value;
  if (column.show === "ticked") return value ? Number(value.slice(0, -1)) / 100 : null;
  // The least or the most may be a date, which is text to a formula.
  return DAY.test(value) ? value : asNumber(value);
}

/** Works out one column for one row. Throws a FormulaError that says what is wrong. */
export function worked(row: Row, column: Column, info: Info, related: Related): Result {
  const columns = new Map((info.columns ?? []).map((c) => [c.name, c]));
  const open = new Set<string>();
  const run = (c: Column): Result => {
    if (c.kind === "rollup") return fromRollup(rollup(row, c, related), c);
    if (c.kind !== "formula") return typed(row, c);
    if (open.has(c.name)) throw new FormulaError(`${c.name} depends on itself.`);
    open.add(c.name);
    const found = evaluate(parse(c.formula ?? ""), (name) => {
      if (name === NAME) return row.title;
      const other = columns.get(name);
      if (!other) throw new FormulaError(`There is no column called ${name}.`);
      return run(other);
    });
    open.delete(c.name);
    return found;
  };
  return run(column);
}

/** The rows with every worked-out cell filled in, so filters, orders, lanes and totals see them. */
export function filled(rows: Row[], info: Info, related: Related): Row[] {
  const made = (info.columns ?? []).filter((c) => c.kind === "formula" || c.kind === "rollup");
  if (!made.length) return rows;
  return rows.map((row) => {
    const props = { ...row.props };
    for (const column of made) {
      if (column.kind === "rollup") {
        props[column.name] = rollup(row, column, related);
        continue;
      }
      try {
        const value = worked(row, column, info, related);
        props[column.name] = Array.isArray(value) ? value : words(value);
      } catch (error) {
        if (!(error instanceof FormulaError)) throw error;
        props[column.name] = WRONG;
      }
    }
    return { ...row, props };
  });
}
