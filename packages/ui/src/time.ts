const pad = (n: number) => String(n).padStart(2, "0");

/** 24-hour "0930". */
export function hhmm(value: string | Date): string {
  const d = new Date(value);
  return `${pad(d.getHours())}${pad(d.getMinutes())}`;
}

export function clockTime(value: string | Date): string {
  const d = new Date(value);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function weekday(value: string | Date): string {
  // A bare date is a calendar day, not midnight UTC.
  const d = typeof value === "string" && value.length === 10 ? new Date(`${value}T12:00`) : value;
  return new Date(d).toLocaleDateString("en-US", { weekday: "short" });
}

export function shortDate(value: string): string {
  const d = new Date(value.length === 10 ? `${value}T12:00` : value);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function ago(value: string | null | undefined, now = Date.now()): string {
  if (!value) return "never";
  const seconds = Math.max(0, (now - new Date(value).getTime()) / 1000);
  if (seconds < 60) return "now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

export function duration(minutes: number | null | undefined): string {
  if (minutes == null) return "—";
  return `${Math.floor(minutes / 60)}h${pad(Math.round(minutes % 60))}`;
}

export function money(value: number, cents = true): string {
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: cents ? 2 : 0,
  });
}

export function signed(value: number): string {
  return `${value >= 0 ? "+" : "−"}${money(Math.abs(value))}`;
}

export function compact(value: number): string {
  return value.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 });
}
