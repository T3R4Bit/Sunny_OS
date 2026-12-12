/** One list for the command palette and the composer's / and @ menus. */
import { Keys } from "@sunny-os/ui";
import type { ReactNode } from "react";

export interface ListItem {
  id: string;
  title: ReactNode;
  /** Text after the title, dimmer. */
  hint?: ReactNode;
  /** Shortcut keys shown beside it. */
  keys?: string[] | null;
  /** A group name shown at the end, as an overline. */
  group?: string;
}

export function CommandList({
  id,
  items,
  active,
  onPick,
  onHover,
  className,
  label,
  empty,
}: {
  id: string;
  items: ListItem[];
  active: number;
  onPick: (index: number) => void;
  onHover: (index: number) => void;
  className: string;
  label: string;
  empty?: ReactNode;
}) {
  return (
    <div id={id} className={`${className} stagger`} role="listbox" aria-label={label}>
      {items.map((item, i) => (
        <button
          type="button"
          role="option"
          id={`${id}-${item.id}`}
          key={item.id}
          aria-selected={i === active}
          tabIndex={-1}
          onPointerMove={() => onHover(i)}
          // Keep focus in the field that drives the list.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onPick(i)}
        >
          <span className="grow truncate">
            {item.title}
            {item.hint && <span className="faint"> {item.hint}</span>}
          </span>
          {item.keys && <Keys keys={item.keys} />}
          {item.group && <span className="label">{item.group}</span>}
        </button>
      ))}
      {items.length === 0 && empty && <p className="empty">{empty}</p>}
    </div>
  );
}

/** Arrow keys move through a list that wraps; returns the new index, or null to let the key be. */
export function stepThrough(key: string, index: number, count: number): number | null {
  if (!count) return null;
  if (key === "ArrowDown") return (index + 1) % count;
  if (key === "ArrowUp") return (index - 1 + count) % count;
  return null;
}
