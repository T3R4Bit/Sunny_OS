/**
 * One open page, kept in step with core. Edits are saved a moment after typing stops. What has not
 * reached core yet is kept on this device, so closing the app or losing the connection costs
 * nothing. Text that changed elsewhere is folded in around the edits made here.
 */
import { ChangeSet, Text } from "@codemirror/state";
import { ApiError, type Schemas } from "@sunny-os/api";
import { difference } from "./model";

type Saved = Schemas["PageSaved"];
type Detail = Schemas["PageDetail"];

/** Unsent text as it is kept on this device. */
export interface Draft {
  text: string;
  /** The version the text was written from, and that version's own text. */
  base: string;
  known: string;
}

export type SaveState =
  | { kind: "saved" }
  | { kind: "editing" }
  | { kind: "saving" }
  /** Not sent; kept on this device and tried again. */
  | { kind: "offline" }
  /** Core refused it. The text is still kept here. */
  | { kind: "refused"; message: string; gone: boolean };

export interface SessionIo {
  /** The text in the editor now. */
  text(): string;
  /** Puts a change from elsewhere into the editor. */
  /** ``by`` names the assistant that wrote it, if one did. */
  apply(change: ChangeSet, by: string): void;
  save(text: string, base: string): Promise<Saved>;
  keep(draft: Draft): void;
  drop(): void;
  onState(state: SaveState): void;
  /** Core kept the text sent as a page of its own, since both sides changed the same lines. */
  onCopy(path: string): void;
  onSaved(page: Detail): void;
  later(work: () => void, ms: number): () => void;
}

export const SAVE_AFTER = 900;
export const RETRY_AFTER = 15_000;

type Arrived = Pick<Detail, "text" | "version"> & { author?: string };

/** The assistant that saved a page last, or nothing when the owner or another program did. */
const assistant = (author = "") =>
  author === "You" || author === "outside Sunny OS" ? "" : author;

function between(before: string, after: string): ChangeSet {
  const found = difference(before, after);
  return found ? ChangeSet.of(found, before.length) : ChangeSet.empty(before.length);
}

export class PageSession {
  /** Text core has, and the changes made here since. */
  private known: string;
  private version: string;
  private since: ChangeSet;
  private sending: { text: string; since: ChangeSet } | null = null;
  private running: Promise<void> | null = null;
  private cancel: (() => void) | null = null;
  private closed = false;
  /** The text once the editor is gone, so that what arrives late still counts. */
  private left: string | null = null;
  state: SaveState = { kind: "saved" };

  constructor(
    page: Pick<Detail, "text" | "version">,
    private readonly io: SessionIo,
  ) {
    this.known = page.text;
    this.version = page.version;
    this.since = ChangeSet.empty(page.text.length);
  }

  private text(): string {
    return this.left ?? this.io.text();
  }

  get dirty(): boolean {
    return !this.since.empty || this.sending !== null;
  }

  private show(state: SaveState) {
    this.state = state;
    this.io.onState(state);
  }

  private keep() {
    this.io.keep({ text: this.text(), base: this.version, known: this.known });
  }

  private wait(ms: number) {
    this.cancel?.();
    this.cancel = this.io.later(() => void this.flush(), ms);
  }

  /** Called for every change typed here. */
  edited(changes: ChangeSet): void {
    this.since = this.since.compose(changes);
    if (this.sending) this.sending.since = this.sending.since.compose(changes);
    this.keep();
    if (this.state.kind !== "offline" && this.state.kind !== "refused") {
      this.show({ kind: "editing" });
    }
    this.wait(SAVE_AFTER);
  }

  /** Sends what is unsaved now. Waits for a save already on its way, then sends the rest. */
  async flush(): Promise<void> {
    this.cancel?.();
    this.cancel = null;
    if (this.running) {
      await this.running;
      if (this.since.empty || this.state.kind === "offline" || this.state.kind === "refused")
        return;
    }
    if (this.since.empty) return;
    this.running = this.send().finally(() => {
      this.running = null;
    });
    await this.running;
  }

  private async send(): Promise<void> {
    const text = this.text();
    const sending = { text, since: ChangeSet.empty(text.length) };
    this.sending = sending;
    this.show({ kind: "saving" });
    let saved: Saved;
    try {
      saved = await this.io.save(text, this.version);
    } catch (error) {
      this.sending = null;
      if (error instanceof ApiError && error.status !== 401 && error.status < 500) {
        this.show({ kind: "refused", message: error.message, gone: error.status === 404 });
      } else {
        this.show({ kind: "offline" });
        if (!this.closed) this.wait(RETRY_AFTER);
      }
      return;
    }
    this.sending = null;
    this.since = sending.since;
    this.known = text;
    this.rebase(saved.page);
    if (saved.copy_path) this.io.onCopy(saved.copy_path);
    this.io.onSaved(saved.page);
    if (this.since.empty) {
      this.io.drop();
      this.show({ kind: "saved" });
    } else {
      this.keep();
      this.show({ kind: "editing" });
      if (!this.closed) this.wait(SAVE_AFTER);
    }
  }

  /** The page as core has it now, after someone else changed it. */
  arrived(page: Arrived): void {
    // While a save is on its way, its reply will bring this change along.
    if (this.sending || page.version === this.version) return;
    this.rebase(page);
    if (this.since.empty) this.io.drop();
    else this.keep();
  }

  private rebase(page: Arrived) {
    if (this.text() === page.text) {
      // Another window already sent this very text. Applying it again would write it twice.
      this.since = ChangeSet.empty(page.text.length);
      this.known = page.text;
      this.version = page.version;
      return;
    }
    const theirs = between(this.known, page.text);
    const change = theirs.map(this.since, true);
    if (this.left !== null) {
      // Nobody sees the editor any more, but the last save must hold both sets of changes.
      this.left = change.apply(Text.of(this.left.split("\n"))).toString();
    } else if (!theirs.empty) {
      this.io.apply(change, assistant(page.author));
    }
    this.since = this.since.map(theirs);
    this.known = page.text;
    this.version = page.version;
  }

  /** Sends the rest without waiting. The draft stays on this device until core has it. */
  close(): void {
    this.left = this.io.text();
    void this.flush();
    this.closed = true;
    this.cancel?.();
  }
}
