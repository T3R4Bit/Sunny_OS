/**
 * Days and times on the Calendar page. Core sends every time with the owner's own offset, so the
 * clock time is read straight from the text and shows the same on a device in another timezone.
 */
import type { Schemas } from "@sunny-os/api";

export type CalendarEvent = Schemas["CalendarEvent"];
export type CalendarView = "week" | "month" | "list";

const two = (n: number) => String(n).padStart(2, "0");
/** Noon, so a clock change never moves the date. */
const noon = (day: string) => new Date(`${day}T12:00`);

export const dayOf = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

export function addDays(day: string, count: number): string {
  const d = noon(day);
  d.setDate(d.getDate() + count);
  return dayOf(d);
}

export function addMonths(day: string, count: number): string {
  const d = noon(day);
  d.setDate(1);
  d.setMonth(d.getMonth() + count);
  return dayOf(d);
}

/** The first day shown and how many: a week from Sunday, or the whole weeks around a month. */
export function range(view: CalendarView, day: string): { start: string; days: number } {
  if (view === "list") return { start: day, days: 30 };
  if (view === "week") return { start: addDays(day, -noon(day).getDay()), days: 7 };
  const first = `${day.slice(0, 7)}-01`;
  const start = addDays(first, -noon(first).getDay());
  const last = addDays(addMonths(first, 1), -1);
  const end = addDays(last, 6 - noon(last).getDay());
  return { start, days: Math.round((+noon(end) - +noon(start)) / 86_400_000) + 1 };
}

export const daysFrom = (start: string, count: number) =>
  Array.from({ length: count }, (_, i) => addDays(start, i));

export const eventDay = (stamp: string) => stamp.slice(0, 10);
export const eventMinutes = (stamp: string) => +stamp.slice(11, 13) * 60 + +stamp.slice(14, 16);

/** ``9:30 AM`` from the clock time in the text. */
export function eventClock(stamp: string): string {
  const minutes = eventMinutes(stamp);
  const hour = Math.floor(minutes / 60);
  return `${hour % 12 || 12}:${two(minutes % 60)} ${hour < 12 ? "AM" : "PM"}`;
}

/** Whether an event covers any of a day. One that ends at midnight does not reach the next. */
export function onDay(event: CalendarEvent, day: string): boolean {
  const last = eventDay(event.end);
  const ends = eventMinutes(event.end) === 0 && last > eventDay(event.start);
  return eventDay(event.start) <= day && (ends ? day < last : day <= last);
}

export interface Placed {
  event: CalendarEvent;
  /** Minutes from midnight on this day. */
  from: number;
  to: number;
  /** Which column of how many, where events overlap. */
  column: number;
  columns: number;
}

const SHORTEST = 24;

/** Where a day's timed events go, side by side where they overlap. */
export function placeDay(events: CalendarEvent[], day: string): Placed[] {
  const placed = events
    .filter((e) => !e.all_day && onDay(e, day))
    .map((event) => {
      const from = eventDay(event.start) < day ? 0 : eventMinutes(event.start);
      const to = eventDay(event.end) > day ? 1440 : eventMinutes(event.end);
      return {
        event,
        from,
        to: Math.min(1440, Math.max(to, from + SHORTEST)),
        column: 0,
        columns: 1,
      };
    })
    .sort((a, b) => a.from - b.from || b.to - a.to);
  let group: Placed[] = [];
  let until = 0;
  const close = () => {
    const columns = Math.max(0, ...group.map((p) => p.column)) + 1;
    for (const p of group) p.columns = columns;
    group = [];
  };
  for (const item of placed) {
    if (item.from >= until) close();
    const taken = new Set(group.filter((p) => p.to > item.from).map((p) => p.column));
    while (taken.has(item.column)) item.column++;
    group.push(item);
    until = Math.max(until, item.to);
  }
  close();
  return placed;
}

/** An hour from now, on the hour, for a new event on a day. */
export function nextHour(day: string, now: Date): string {
  const hour = day === dayOf(now) ? Math.min(23, now.getHours() + 1) : 9;
  return `${day}T${two(hour)}:00`;
}

/** Adds minutes to ``2026-12-20T14:00``. */
export function addMinutes(stamp: string, minutes: number): string {
  const total = eventMinutes(stamp) + minutes;
  const day = addDays(eventDay(stamp), Math.floor(total / 1440));
  const rest = ((total % 1440) + 1440) % 1440;
  return `${day}T${two(Math.floor(rest / 60))}:${two(rest % 60)}`;
}

const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" });
const LONG = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric" });

export const monthName = (day: string) => MONTH.format(noon(day));
export const longDay = (day: string) => LONG.format(noon(day));
