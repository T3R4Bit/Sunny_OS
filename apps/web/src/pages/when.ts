/** How an alarm time is written: the day in words, the time in 12-hour form. */
import { clockTime, shortDate, weekday } from "@sunny-os/ui";

const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export function dayTime(value: string, now = Date.now()): string {
  const at = new Date(value);
  const today = new Date(now);
  // Rounded: a day with a clock change is 23 or 25 hours long.
  const days = Math.round((midnight(at) - midnight(today)) / 86_400_000);
  let day = `${weekday(at)}, ${shortDate(value)}`;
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
