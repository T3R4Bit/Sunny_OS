/**
 * How an alarm time is written: the day in words, the time in 12-hour form, both in Sunny OS's
 * timezone so a device set elsewhere shows the time that was typed.
 */
import { clockTime, shortDate, weekday } from "@sunny-os/ui";

const formats = new Map<string, Intl.DateTimeFormat>();

/** The wall clock in a zone, held in a Date whose local fields read the same. */
function wall(instant: Date, timeZone: string): Date {
  let format = formats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
    });
    formats.set(timeZone, format);
  }
  const parts = Object.fromEntries(format.formatToParts(instant).map((p) => [p.type, p.value]));
  return new Date(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!);
}

const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const two = (n: number) => String(n).padStart(2, "0");

export function dayTime(value: string, timeZone: string, now = Date.now()): string {
  const at = wall(new Date(value), timeZone);
  const today = wall(new Date(now), timeZone);
  // Rounded: a day with a clock change is 23 or 25 hours long.
  const days = Math.round((midnight(at) - midnight(today)) / 86_400_000);
  const date = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  let day = `${weekday(at)}, ${shortDate(date)}`;
  if (days === 0) day = "Today";
  else if (days === 1) day = "Tomorrow";
  else if (days === -1) day = "Yesterday";
  if (at.getFullYear() !== today.getFullYear()) day = `${day} ${at.getFullYear()}`;
  return `${day} at ${clockTime(at)}`;
}

export function until(value: string, now = Date.now()): string {
  const minutes = Math.round((new Date(value).getTime() - now) / 60_000);
  const size = Math.abs(minutes);
  let span: string;
  if (size < 1) return "now";
  if (size < 60) span = `${size} min`;
  else if (size < 1440) {
    const rest = size % 60;
    span = `${Math.floor(size / 60)} h${rest ? ` ${rest} min` : ""}`;
  } else {
    const days = Math.floor(size / 1440);
    span = `${days} ${days === 1 ? "day" : "days"}`;
  }
  return minutes > 0 ? `in ${span}` : `${span} ago`;
}
