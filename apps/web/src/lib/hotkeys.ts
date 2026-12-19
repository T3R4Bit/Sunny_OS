/**
 * Keyboard shortcuts. One listener for the whole app; pages add their own keys while they are shown.
 * Keys are single characters or two-key chords such as "g d". Nothing fires while typing in a field,
 * with Ctrl, Alt or the Command key held, or while a dialog is open.
 */
import { useEffect, useRef } from "react";

/** Second key of a "go to" chord, by page. The first key is G. */
export const GO_KEYS: Record<string, string> = {
  "/": "d",
  "/debrief": "b",
  "/observer": "o",
  "/ask": "q",
  "/workspace": "w",
  "/calendar": "k",
  "/todos": "t",
  "/shopping": "l",
  "/mail": "e",
  "/alarms": "a",
  "/projects": "p",
  "/money": "m",
  "/health": "h",
  "/chats": "c",
  "/agents": "s",
  "/network": "n",
  "/settings": ",",
};

/** The key the platform calls Control. */
export const MOD =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘" : "Ctrl";

/** How a key is shown: letters in capitals, the rest as typed. */
export const shown = (key: string) => (key.length === 1 ? key.toUpperCase() : key);

/** The keys of a "go to" chord for a page, ready to show, or null. */
export function goKeys(path: string): string[] | null {
  const key = GO_KEYS[path];
  return key ? ["G", shown(key)] : null;
}

export interface Shortcut {
  keys: string[];
  label: string;
}

/** What the shortcut help lists, beyond the "go to" chords. */
export const SHORTCUTS: { group: string; items: Shortcut[] }[] = [
  {
    group: "Anywhere",
    items: [
      { keys: ["C"], label: "Quick add: a note, a to-do or an event" },
      { keys: [MOD, "K"], label: "Command palette" },
      { keys: ["?"], label: "Keyboard shortcuts" },
      { keys: ["/"], label: "Search this page, or open the palette" },
      { keys: [MOD, "B"], label: "Hide or show the sidebar" },
      { keys: ["Esc"], label: "Close a dialog" },
    ],
  },
  {
    group: "On a page",
    items: [
      { keys: ["N"], label: "New page, event, chat, to-do, shopping item, alarm or project" },
      { keys: ["E"], label: "Edit the dashboard layout" },
      { keys: ["[", "]"], label: "Debrief: earlier or later day" },
    ],
  },
  {
    group: "Writing a page",
    items: [
      { keys: ["/"], label: "Headings, lists, tables and other blocks" },
      { keys: ["[", "["], label: "Link to a page" },
      { keys: [MOD, "Enter"], label: "Open the link or tick the to-do at the cursor" },
      { keys: [MOD, "/"], label: "The block's menu: duplicate, delete, turn into" },
      { keys: [MOD, "Shift", "↑"], label: "Move the block up, or ↓ for down" },
      { keys: [MOD, "F"], label: "Find and replace" },
      { keys: [MOD, "B"], label: "Bold" },
      { keys: [MOD, "I"], label: "Italic" },
      { keys: [MOD, "Shift", "M"], label: "Comment" },
    ],
  },
  {
    group: "In a chat",
    items: [
      { keys: [MOD, "."], label: "Show or hide the context drawer" },
      { keys: ["Enter"], label: "Send" },
      { keys: ["Shift", "Enter"], label: "New line" },
      { keys: ["@"], label: "Attach a server file" },
      { keys: ["L"], label: "Listen to the last reply, or stop" },
    ],
  },
];

/** True when the key belongs to whatever has focus: a field, a select or editable text. */
export function isTyping(target: EventTarget | null): boolean {
  const node = target as { closest?: (selector: string) => unknown } | null;
  return !!node?.closest?.(
    'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="combobox"], [data-editor]',
  );
}

/** The key as bindings name it, or null when it is not one a shortcut can use. */
export function keyName(event: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}): string | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (event.key.length !== 1) return null;
  return event.key.toLowerCase();
}

/**
 * Turns keys into bindings. A key that starts a chord waits for the next one, up to `timeout`;
 * a key that fits no chord starts over on its own.
 */
export function chords(timeout = 1500) {
  let prefix = "";
  let at = 0;
  return (key: string, known: string[], now: number): string | null => {
    const starts = (combo: string) => known.some((k) => k.startsWith(`${combo} `));
    if (prefix && now - at < timeout) {
      const combo = `${prefix} ${key}`;
      prefix = "";
      if (known.includes(combo)) return combo;
    }
    prefix = "";
    if (starts(key)) {
      prefix = key;
      at = now;
      return null;
    }
    return known.includes(key) ? key : null;
  };
}

type Handler = () => void;
type Layer = { current: Record<string, Handler> };

const layers: Layer[] = [];
const match = chords();
let listening = false;

function onKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.repeat) return;
  if (isTyping(event.target) || document.querySelector("dialog[open]")) return;
  const key = keyName(event);
  if (!key) return;
  const known = [...new Set(layers.flatMap((layer) => Object.keys(layer.current)))];
  const combo = match(key, known, Date.now());
  if (!combo) return;
  // The most recent layer wins: a page's own key over the shell's.
  for (let i = layers.length - 1; i >= 0; i--) {
    const handler = layers[i]!.current[combo];
    if (handler) {
      event.preventDefault();
      handler();
      return;
    }
  }
}

/** Adds keys while the calling component is shown. Handlers may change on every render. */
export function useHotkeys(bindings: Record<string, Handler>, enabled = true): void {
  const layer = useRef(bindings);
  layer.current = bindings;
  useEffect(() => {
    if (!enabled) return;
    if (!listening) {
      window.addEventListener("keydown", onKey);
      listening = true;
    }
    layers.push(layer);
    return () => {
      layers.splice(layers.indexOf(layer), 1);
    };
  }, [enabled]);
}

/** Focuses the page's own search field, if it has one. */
export function focusSearch(): boolean {
  const field = document.querySelector<HTMLElement>("[data-search]");
  field?.focus();
  return !!field;
}
