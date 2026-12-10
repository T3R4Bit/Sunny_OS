import { useVirtualizer } from "@tanstack/react-virtual";
import { type ReactNode, useEffect, useRef } from "react";

/**
 * A windowed list. `stickToEnd` keeps a chat pinned to its newest message until the reader scrolls
 * up; `onAtEnd` says when that changes, and a new `pin` value scrolls back down.
 */
export function VirtualList<T>({
  items,
  render,
  getKey,
  estimate = 40,
  className,
  stickToEnd,
  label,
  onAtEnd,
  pin,
}: {
  items: T[];
  render: (item: T, index: number) => ReactNode;
  getKey: (item: T, index: number) => string;
  estimate?: number;
  className?: string;
  stickToEnd?: boolean;
  label?: string;
  onAtEnd?: (atEnd: boolean) => void;
  pin?: number;
}) {
  const parent = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const virtual = useVirtualizer({
    count: items.length,
    getScrollElement: () => parent.current,
    estimateSize: () => estimate,
    getItemKey: (index) => getKey(items[index]!, index),
    overscan: 8,
  });
  const total = virtual.getTotalSize();

  // biome-ignore lint/correctness/useExhaustiveDependencies: total is the signal to re-pin
  useEffect(() => {
    const node = parent.current;
    if (stickToEnd && atEnd.current && node) node.scrollTop = node.scrollHeight;
  }, [stickToEnd, total, items.length]);

  useEffect(() => {
    const node = parent.current;
    if (!pin || !node) return;
    atEnd.current = true;
    onAtEnd?.(true);
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    node.scrollTo({ top: node.scrollHeight, behavior: still ? "auto" : "smooth" });
  }, [pin, onAtEnd]);

  return (
    <div
      ref={parent}
      className={`virtual ${className ?? ""}`}
      role="group"
      aria-label={label}
      onScroll={() => {
        const node = parent.current!;
        const now = node.scrollHeight - node.scrollTop - node.clientHeight < 60;
        if (now !== atEnd.current) onAtEnd?.(now);
        atEnd.current = now;
      }}
    >
      <div className="virtual-inner" style={{ height: total }}>
        {virtual.getVirtualItems().map((row) => (
          <div
            key={row.key}
            data-index={row.index}
            ref={virtual.measureElement}
            className="virtual-row"
            style={{ transform: `translateY(${row.start}px)` }}
          >
            {render(items[row.index]!, row.index)}
          </div>
        ))}
      </div>
    </div>
  );
}
