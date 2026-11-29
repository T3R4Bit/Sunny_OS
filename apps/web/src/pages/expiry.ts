const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

export function expiryText(left: number): string {
  if (left < 0) return `expired ${days(-left)} ago`;
  if (left === 0) return "expires today";
  return `in ${days(left)}`;
}
