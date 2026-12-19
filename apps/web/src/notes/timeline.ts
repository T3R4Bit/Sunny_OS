/** Where rows stand on a timeline, and what moving or stretching one does to its dates. */
import { addDays, addMonths, daysFrom } from "./calendar";
import { asText, cell, type Info, type Row } from "./database";

export type Scale = "weeks" | "months" | "year";

/** The width of a day, and how far one step of the arrows goes. */
export const SCALES: Record<Scale, { day: number; months: number }> = {
  weeks: { day: 32, months: 1 },
  months: { day: 12, months: 3 },
  year: { day: 4, months: 12 },
};

const DAY = /^\d{4}-\d{2}-\d{2}/;
const noon = (day: string) => Date.parse(`${day}T12:00Z`);
export const daysBetween = (from: string, to: string) =>
  Math.round((noon(to) - noon(from)) / 86_400_000);

export interface Bar {
  row: Row;
  from: string;
  to: string;
}

/** The rows that have a first day, earliest first. An end before the start is left out. */
export function bars(rows: Row[], info: Info, start: string, end: string): Bar[] {
  const day = (row: Row, name: string) => {
    const column = info.columns?.find((c) => c.name === name);
    const text = column ? asText(cell(row, column)) : "";
    return DAY.test(text) ? text.slice(0, 10) : "";
  };
  return rows
    .map((row) => {
      const from = day(row, start);
      const to = day(row, end);
      const usable = to >= from;
      return { row, from, to: usable ? to : from };
    })
    .filter((bar) => bar.from)
    .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
}

/** The days to draw around one: from the first of a month, long enough for the scale. */
export function frame(day: string, scale: Scale): string[] {
  const first = `${addMonths(day, scale === "year" ? -2 : -1).slice(0, 7)}-01`;
  const last = addMonths(first, scale === "weeks" ? 4 : scale === "months" ? 9 : 18);
  return daysFrom(first, daysBetween(first, last));
}

/** Another day in a date that may have a time, which stays. */
export const onDay = (value: string, day: string) => day + value.slice(10);

export type Grip = "move" | "start" | "end";

/** The first and last day after a drag by some days. Stretching never turns a bar around. */
export function dragged(bar: Pick<Bar, "from" | "to">, by: number, grip: Grip) {
  const from = grip === "end" ? bar.from : addDays(bar.from, by);
  const to = grip === "start" ? bar.to : addDays(bar.to, by);
  if (from <= to) return { from, to };
  return grip === "start" ? { from: to, to } : { from, to: from };
}
