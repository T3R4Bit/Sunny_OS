const pad = (n: number) => String(n).padStart(2, "0");

// Building an Intl formatter costs far more than using one.
const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short" });
const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const usd = (digits: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
const CENTS = usd(2);
const WHOLE = usd(0);
const COMPACT = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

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
  return WEEKDAY.format(new Date(d));
}

export function shortDate(value: string): string {
  const d = new Date(value.length === 10 ? `${value}T12:00` : value);
  return MONTH_DAY.format(d);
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
  return (cents ? CENTS : WHOLE).format(value);
}

export function signed(value: number): string {
  return `${value >= 0 ? "+" : "−"}${money(Math.abs(value))}`;
}

export function compact(value: number): string {
  return COMPACT.format(value);
}
