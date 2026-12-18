import { ChangeSet, Text } from "@codemirror/state";
import { ApiError } from "@sunny-os/api";
import { beforeEach, describe, expect, it } from "vitest";
import { type Draft, PageSession, type SaveState } from "./session";

type Reply = { text: string; version: string; copy?: string } | Error;

/** An editor and a core that answers when told to. */
function setup(text = "one\ntwo\n") {
  let doc = Text.of(text.split("\n"));
  let draft: Draft | null = null;
  const sent: { text: string; base: string }[] = [];
  const states: SaveState["kind"][] = [];
  const copies: string[] = [];
  const writers: string[] = [];
  const answers: ((reply: Reply) => void)[] = [];
  const timers = new Set<() => void>();
  const session = new PageSession(
    { text, version: "v1" },
    {
      text: () => doc.toString(),
      apply: (change, by) => {
        writers.push(by);
        doc = change.apply(doc);
      },
      save: (body, base) => {
        sent.push({ text: body, base });
        return new Promise((resolve, reject) => {
          answers.push((reply) => {
            if (reply instanceof Error) return reject(reply);
            const page = { text: reply.text, version: reply.version } as never;
            resolve({ page, merged: false, copy_path: reply.copy ?? null });
          });
        });
      },
      keep: (next) => {
        draft = next;
      },
      drop: () => {
        draft = null;
      },
      onState: (state) => states.push(state.kind),
      onCopy: (path) => copies.push(path),
      onSaved: () => {},
      later: (work) => {
        timers.add(work);
        return () => timers.delete(work);
      },
    },
  );
  const settle = () => new Promise((done) => setTimeout(done, 0));
  return {
    session,
    sent,
    states,
    copies,
    writers,
    doc: () => doc.toString(),
    draft: () => draft,
    type(at: number, insert: string, remove = 0) {
      const change = ChangeSet.of({ from: at, to: at + remove, insert }, doc.length);
      doc = change.apply(doc);
      session.edited(change);
    },
    async tick() {
      const due = [...timers];
      timers.clear();
      for (const work of due) work();
      await settle();
    },
    async answer(reply: Reply) {
      answers.shift()!(reply);
      await settle();
    },
    waiting: () => timers.size,
  };
}

let s: ReturnType<typeof setup>;
beforeEach(() => {
  s = setup();
});

describe("saving a page", () => {
  it("saves once typing stops, and keeps a draft until core has it", async () => {
    s.type(0, "A");
    s.type(1, "B");
    expect(s.draft()).toEqual({ text: "ABone\ntwo\n", base: "v1", known: "one\ntwo\n" });
    expect(s.waiting()).toBe(1);
    await s.tick();
    expect(s.sent).toEqual([{ text: "ABone\ntwo\n", base: "v1" }]);
    await s.answer({ text: "ABone\ntwo\n", version: "v2" });
    expect(s.draft()).toBeNull();
    expect(s.session.dirty).toBe(false);
    expect(s.states.at(-1)).toBe("saved");
  });

  it("sends what was typed during a save afterwards, from the new version", async () => {
    s.type(0, "A");
    await s.tick();
    s.type(1, "B");
    await s.answer({ text: "Aone\ntwo\n", version: "v2" });
    expect(s.draft()).toEqual({ text: "ABone\ntwo\n", base: "v2", known: "Aone\ntwo\n" });
    await s.tick();
    expect(s.sent.at(-1)).toEqual({ text: "ABone\ntwo\n", base: "v2" });
  });

  it("folds a merged reply in around text typed meanwhile", async () => {
    s.type(0, "A");
    await s.tick();
    s.type(1, "B");
    await s.answer({ text: "Aone\ntwo\nfrom the phone\n", version: "v2" });
    expect(s.doc()).toBe("ABone\ntwo\nfrom the phone\n");
    await s.tick();
    expect(s.sent.at(-1)).toEqual({ text: "ABone\ntwo\nfrom the phone\n", base: "v2" });
  });

  it("shows the other text when both changed the same lines, and names the copy", async () => {
    s.type(0, "mine ");
    await s.tick();
    await s.answer({ text: "theirs\n", version: "v2", copy: "List (other version)" });
    expect(s.doc()).toBe("theirs\n");
    expect(s.copies).toEqual(["List (other version)"]);
  });
});

describe("changes from elsewhere", () => {
  it("replaces the text when nothing is unsaved", () => {
    s.session.arrived({ text: "one\n2\n", version: "v2" });
    expect(s.doc()).toBe("one\n2\n");
    expect(s.session.dirty).toBe(false);
  });

  it("keeps unsaved edits, and saves them from the new version", async () => {
    s.type(0, "A");
    s.session.arrived({ text: "one\ntwo\nthree\n", version: "v2" });
    expect(s.doc()).toBe("Aone\ntwo\nthree\n");
    expect(s.draft()).toEqual({
      text: "Aone\ntwo\nthree\n",
      base: "v2",
      known: "one\ntwo\nthree\n",
    });
    await s.tick();
    expect(s.sent).toEqual([{ text: "Aone\ntwo\nthree\n", base: "v2" }]);
  });

  it("says which assistant wrote a change, and no one for the owner's own devices", () => {
    s.session.arrived({ text: "one\n2\n", version: "v2", author: "Sunny" });
    s.session.arrived({ text: "one\n3\n", version: "v3", author: "You" });
    s.session.arrived({ text: "one\n4\n", version: "v4", author: "outside Sunny OS" });
    expect(s.writers).toEqual(["Sunny", "", ""]);
  });

  it("does not write the same edit twice when another window sent it first", async () => {
    s.type(3, " more");
    s.session.arrived({ text: "one more\ntwo\n", version: "v2" });
    expect(s.doc()).toBe("one more\ntwo\n");
    expect(s.session.dirty).toBe(false);
    expect(s.draft()).toBeNull();
    await s.tick();
    expect(s.sent).toEqual([]);
  });

  it("leaves a change that arrives during a save to its reply", async () => {
    s.type(0, "A");
    await s.tick();
    s.session.arrived({ text: "one\ntwo\nthree\n", version: "v2" });
    expect(s.doc()).toBe("Aone\ntwo\n");
    await s.answer({ text: "Aone\ntwo\nthree\n", version: "v3" });
    expect(s.doc()).toBe("Aone\ntwo\nthree\n");
  });
});

describe("when core cannot take it", () => {
  it("keeps the draft and tries again", async () => {
    s.type(0, "A");
    await s.tick();
    await s.answer(new TypeError("Failed to fetch"));
    expect(s.states.at(-1)).toBe("offline");
    expect(s.draft()?.text).toBe("Aone\ntwo\n");
    expect(s.waiting()).toBe(1);
    s.type(1, "B");
    expect(s.states.at(-1)).toBe("offline");
    await s.tick();
    await s.answer({ text: "ABone\ntwo\n", version: "v2" });
    expect(s.states.at(-1)).toBe("saved");
    expect(s.draft()).toBeNull();
  });

  it("says why when core refuses, and keeps the text", async () => {
    s.type(0, "A");
    await s.tick();
    await s.answer(new ApiError(404, "There is no such page."));
    expect(s.session.state).toEqual({
      kind: "refused",
      message: "There is no such page.",
      gone: true,
    });
    expect(s.draft()?.text).toBe("Aone\ntwo\n");
    expect(s.waiting()).toBe(0);
  });

  it("keeps another device's change when the page is closed during a save", async () => {
    s.type(0, "A");
    await s.tick();
    s.type(1, "B");
    s.session.close();
    expect(s.sent).toHaveLength(1);
    await s.answer({ text: "Aone\ntwo\nfrom the phone\n", version: "v2" });
    expect(s.sent.at(-1)).toEqual({ text: "ABone\ntwo\nfrom the phone\n", base: "v2" });
  });

  it("sends the rest when the page is closed", async () => {
    s.type(0, "A");
    s.session.close();
    expect(s.sent).toHaveLength(1);
    await s.answer(new TypeError("Failed to fetch"));
    expect(s.draft()?.text).toBe("Aone\ntwo\n");
    expect(s.waiting()).toBe(0);
  });
});
