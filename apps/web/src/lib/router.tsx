import { type AnchorHTMLAttributes, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};
window.addEventListener("popstate", notify);
window.addEventListener("hashchange", notify);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function navigate(to: string, replace = false): void {
  history[replace ? "replaceState" : "pushState"](null, "", to);
  notify();
}

export function useLocation(): { path: string; query: URLSearchParams; hash: string } {
  const href = useSyncExternalStore(
    subscribe,
    () => location.pathname + location.search + location.hash,
  );
  const url = new URL(href, location.origin);
  return { path: url.pathname, query: url.searchParams, hash: url.hash.slice(1) };
}

export function Link({
  to,
  onClick,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & {
  to: string;
}) {
  return (
    <a
      href={to}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey) return;
        event.preventDefault();
        navigate(to);
      }}
      {...props}
    />
  );
}
