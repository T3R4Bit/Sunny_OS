/** What a database view shows: which rows, in what order, in which lanes, with which totals. */
import type { Schemas } from "@sunny-os/api";

export type Column = Schemas["DatabaseColumn"];
export type View = Schemas["DatabaseView"];
export type Filter = Schemas["DatabaseFilter"];
export type Info = Schemas["DatabaseInfo"];
export type Row = Schemas["DatabaseRow"];
export type Value = string | string[];
type Kind = NonNullable<Column["kind"]>;

export const KINDS: { value: Kind; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "number", label: "Number" },
  { value: "select", label: "Select" },
  { value: "multi", label: "Multi-select" },
  { value: "date", label: "Date" },
  { value: "checkbox", label: "Checkbox" },
  { value: "url", label: "Link" },
  { value: "page", label: "Pages" },
  { value: "formula", label: "Formula" },
  { value: "rollup", label: "Rollup of other pages" },
  { value: "created", label: "Created" },
  { value: "edited", label: "Last edited" },
];

/** The column every database has: the name of each row's page. */
export const NAME = "Name";

export const asText = (value: Value | undefined): string =>
  Array.isArray(value) ? value.join(", ") : (value ?? "");

/** A row's cell. The name and the two times are not properties, so they are looked up here. */
export function cell(row: Row, column: Pick<Column, "name" | "kind">): Value | undefined {
  if (column.name === NAME) return row.title;
  if (column.kind === "created") return row.created_at;
  if (column.kind === "edited") return row.updated_at;
  return row.props[column.name];
}

const columnOf = (info: Info, name: string): Pick<Column, "name" | "kind"> =>
  info.columns?.find((c) => c.name === name) ?? { name, kind: "text" };

/** ``1,234.5`` and ``12 kg`` are numbers to a person, so they are here as well. */
export function asNumber(value: Value | undefined): number | null {
  const found = /^-?[\d,]*\.?\d+/.exec(asText(value).trim());
  if (!found) return null;
  const number = Number(found[0].replaceAll(",", ""));
  return Number.isFinite(number) ? number : null;
}

const yes = (value: Value | undefined) => asText(value).toLowerCase() === "true";

export function passes(row: Row, filter: Filter, info: Info): boolean {
  const column = columnOf(info, filter.column);
  const value = cell(row, column);
  const have = asText(value).toLowerCase();
  const want = (filter.value ?? "").toLowerCase();
  const among = Array.isArray(value) ? value.map((v) => v.toLowerCase()) : [have];
  const number = asNumber(value);
  const limit = asNumber(filter.value);
  switch (filter.op) {
    case "is":
      return column.kind === "checkbox" ? yes(value) === (want === "true") : among.includes(want);
    case "is not":
      return column.kind === "checkbox" ? yes(value) !== (want === "true") : !among.includes(want);
    case "contains":
      return have.includes(want);
    case "lacks":
      return !have.includes(want);
    case "is empty":
      return !have;
    case "is not empty":
      return !!have;
    // Dates are written year first, so their text sorts as they do.
    case "before":
      return !!have && have.slice(0, 10) < want;
    case "after":
      return !!have && have.slice(0, 10) > want;
    case "more than":
      return number !== null && limit !== null && number > limit;
    case "less than":
      return number !== null && limit !== null && number < limit;
  }
}

function compare(a: Value | undefined, b: Value | undefined, column: Column | undefined): number {
  const worked = column?.kind === "formula" || column?.kind === "rollup";
  const plain = (v: Value | undefined) => /^-?[\d.,]+%?$/.test(asText(v).trim());
  if (column?.kind === "number" || (worked && plain(a) && plain(b))) {
    return (asNumber(a) ?? 0) - (asNumber(b) ?? 0);
  }
  if (column?.kind === "checkbox") return Number(yes(a)) - Number(yes(b));
  if (column?.kind === "select") {
    const order = column.options ?? [];
    const place = (v: Value | undefined) => {
      const at = order.indexOf(asText(v));
      return at < 0 ? order.length : at;
    };
    return place(a) - place(b);
  }
  return asText(a).localeCompare(asText(b), undefined, { numeric: true, sensitivity: "base" });
}

/** The rows a view shows, in its order. Empty cells always come last. */
export function shownRows(rows: Row[], info: Info, view: View): Row[] {
  const kept = rows.filter((row) => (view.filters ?? []).every((f) => passes(row, f, info)));
  if (!view.sort) return kept;
  const column = info.columns?.find((c) => c.name === view.sort);
  const look = columnOf(info, view.sort);
  return [...kept].sort((a, b) => {
    const [one, two] = [cell(a, look), cell(b, look)];
    const empty = Number(!asText(one)) - Number(!asText(two));
    return empty || compare(one, two, column) * (view.descending ? -1 : 1);
  });
}

export interface Lane {
  /** Empty for rows without a value. */
  value: string;
  rows: Row[];
}

/** A board's lanes: one per choice, then values no choice names, then rows without one. */
export function lanes(rows: Row[], info: Info, group: string): Lane[] {
  const column = info.columns?.find((c) => c.name === group);
  const values = [...(column?.options ?? [])];
  const of = (row: Row) => {
    const value = cell(row, columnOf(info, group));
    return (Array.isArray(value) ? value[0] : value) ?? "";
  };
  for (const row of rows) if (of(row) && !values.includes(of(row))) values.push(of(row));
  return [...values, ""]
    .map((value) => ({ value, rows: rows.filter((row) => of(row) === value) }))
    .filter((lane) => lane.value || lane.rows.length > 0);
}

export const TOTALS = ["filled", "sum", "average", "least", "most"] as const;
export type Total = (typeof TOTALS)[number];

const neat = (n: number) => String(Math.round(n * 100) / 100);

export function total(rows: Row[], column: Column, kind: Total): string {
  const values = rows.map((row) => cell(row, column));
  const filled = values.filter((v) => (column.kind === "checkbox" ? yes(v) : asText(v)));
  if (kind === "filled") return `${filled.length} of ${rows.length}`;
  const numbers = values.map(asNumber).filter((n) => n !== null);
  if (column.kind === "date" && (kind === "least" || kind === "most")) {
    const days = filled.map(asText).sort();
    return (kind === "least" ? days[0] : days.at(-1)) ?? "";
  }
  if (!numbers.length) return "";
  if (kind === "least") return neat(Math.min(...numbers));
  if (kind === "most") return neat(Math.max(...numbers));
  const sum = numbers.reduce((a, b) => a + b, 0);
  return neat(kind === "sum" ? sum : sum / numbers.length);
}

/** What a new row should hold so that the view it was made in shows it. */
export function starting(view: View, info: Info, lane?: string): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (const f of view.filters ?? []) {
    const column = info.columns?.find((c) => c.name === f.column);
    if (column && f.op === "is" && f.value) {
      out[f.column] = column.kind === "multi" ? [f.value] : f.value;
    }
  }
  if (lane && view.group) {
    const multi = columnOf(info, view.group).kind === "multi";
    out[view.group] = multi ? [lane] : lane;
  }
  return out;
}

/** A search and picked choices that narrow what a view shows, for a moment. Nothing is saved. */
export interface Narrow {
  text: string;
  /** Picked values by column. A row needs all of them in a multi-select, one in a select. */
  picked: Record<string, string[]>;
}

export const NO_NARROW: Narrow = { text: "", picked: {} };

const CHIP_LIMIT = 30;

export interface Chips {
  column: Column;
  values: string[];
}

/** The choices to narrow by: each select and multi-select's values that some row has. */
export function chipsOf(rows: Row[], info: Info): Chips[] {
  const out: Chips[] = [];
  for (const column of info.columns ?? []) {
    if (column.kind !== "select" && column.kind !== "multi") continue;
    const used = new Set<string>();
    for (const row of rows) {
      const value = row.props[column.name];
      for (const v of Array.isArray(value) ? value : value ? [value] : []) used.add(v);
    }
    const known = (column.options ?? []).filter((o) => used.has(o));
    const rest = [...used]
      .filter((v) => !known.includes(v))
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
    const values = [...known, ...rest].slice(0, CHIP_LIMIT);
    if (values.length) out.push({ column, values });
  }
  return out;
}

export const narrowing = (narrow: Narrow) =>
  !!narrow.text.trim() || Object.values(narrow.picked).some((v) => v.length);

/** The rows that have the words searched for and every picked choice. */
export function narrowed(rows: Row[], info: Info, narrow: Narrow): Row[] {
  const words = narrow.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const picks = Object.entries(narrow.picked).filter(([, values]) => values.length);
  if (!words.length && !picks.length) return rows;
  return rows.filter((row) => {
    const said = [row.title, row.summary ?? "", ...Object.values(row.props).map(asText)]
      .join("\n")
      .toLowerCase();
    if (!words.every((w) => said.includes(w))) return false;
    return picks.every(([name, values]) => {
      const value = row.props[name];
      const have = (Array.isArray(value) ? value : value ? [value] : []).map((v) =>
        v.toLowerCase(),
      );
      const multi = columnOf(info, name).kind === "multi";
      const has = (v: string) => have.includes(v.toLowerCase());
      return multi ? values.every(has) : values.some(has);
    });
  });
}

/** What a new row should hold so that the picked choices still show it. */
export function pickedValues(info: Info, narrow: Narrow): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (const [name, values] of Object.entries(narrow.picked)) {
    if (!values.length) continue;
    if (columnOf(info, name).kind === "multi") out[name] = values;
    else if (values.length === 1) out[name] = values[0]!;
  }
  return out;
}

/**
 * Values for a new row from several places at once, such as a view's filters, picked chips and a
 * board's lane. A multi-select gets every value any of them names; anything else takes the last.
 */
export function merged(info: Info, ...parts: Record<string, Value>[]): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (const part of parts) {
    for (const [name, value] of Object.entries(part)) {
      const before = out[name];
      if (columnOf(info, name).kind === "multi" && before !== undefined) {
        const all = [...(Array.isArray(before) ? before : [before])];
        for (const v of Array.isArray(value) ? value : [value]) {
          if (!all.some((have) => have.toLowerCase() === v.toLowerCase())) all.push(v);
        }
        out[name] = all;
      } else {
        out[name] = value;
      }
    }
  }
  return out;
}
