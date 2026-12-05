/** What the update buttons work out for themselves. */

/** Core lets a request this old be replaced: the Pi was off, or its updater stopped. */
const STALE_MS = 30 * 60_000;
/** How long after its last visit the updater still counts as there. */
const SEEN_MS = 5 * 60_000;

export function waitingOn(
  state: { pending?: string | null; requested_at?: string | null },
  now: number,
): boolean {
  if (!state.pending) return false;
  return !state.requested_at || now - Date.parse(state.requested_at) < STALE_MS;
}

export function connected(seenAt: string | null | undefined, now: number): boolean {
  return !!seenAt && now - Date.parse(seenAt) < SEEN_MS;
}

/** True when core now serves scripts or styles that this page did not load. */
export function outdated(served: readonly string[], loaded: readonly string[]): boolean {
  return served.some((asset) => !loaded.includes(asset));
}
