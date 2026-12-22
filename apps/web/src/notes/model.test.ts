import { describe, expect, it } from "vitest";
import {
  above,
  buildTree,
  canMove,
  difference,
  likely,
  linkTo,
  openProjects,
  type PageRow,
  pageFromUrl,
  pageHref,
  recent,
  shownTitle,
} from "./model";

const row = (path: string, more: Partial<PageRow> = {}): PageRow => ({
  path,
  title: path.split("/").at(-1)!,
  parent: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "",
  summary: "",
  updated_at: "",
  folder_only: false,
  read_only: false,
  project: false,
  status: "",
  event: false,
  icon: "",
  favorite: false,
  database: false,
  category: "",
  ...more,
});

describe("pages", () => {
  it("nests pages under their parents in the order given", () => {
    const tree = buildTree([row("b"), row("b/z"), row("b/a"), row("a")]);
    expect(tree.map((n) => n.row.path)).toEqual(["b", "a"]);
    expect(tree[0]!.children.map((n) => n.row.path)).toEqual(["b/z", "b/a"]);
  });

  it("turns any name into an address and back", () => {
    for (const path of ["notes/Café & more", "a/50% off?", "2026-12-20 Dentist", "x/#1"]) {
      expect(pageFromUrl(pageHref(path))).toBe(path);
    }
    expect(pageFromUrl("/workspace")).toBe("");
    expect(pageFromUrl("/workspace/%E0%A4%A")).toBe("%E0%A4%A");
    expect(above("a/b/c")).toEqual(["a", "a/b"]);
  });

  it("shows an event without the day in its file name", () => {
    expect(shownTitle(row("calendar/2026/2026-12-20 Dentist", { event: true }))).toBe("Dentist");
    expect(shownTitle(row("2026-12-20 Notes"))).toBe("2026-12-20 Notes");
  });

  it("lists recent pages without folders, events, memory or generated ones", () => {
    const rows = [
      row("old", { updated_at: "2026-12-01T00:00:00+00:00" }),
      row("new", { updated_at: "2026-12-02T00:00:00+00:00" }),
      row("folder", { folder_only: true, updated_at: "2026-12-09" }),
      row("Hermes/SOUL", { read_only: true, updated_at: "2026-12-09" }),
      row("projects/a/__m", { updated_at: "2026-12-09" }),
    ];
    expect(recent(rows, 5).map((r) => r.path)).toEqual(["new", "old"]);
  });

  it("links by name, or by path when two pages share it", () => {
    const rows = [row("a/Note"), row("b/note"), row("b/Other")];
    expect(linkTo(rows[2]!, rows)).toBe("Other");
    expect(linkTo(rows[0]!, rows)).toBe("a/Note");
  });

  it("does not let a page move into itself or stay put", () => {
    expect(canMove("a/b", "c")).toBe(true);
    expect(canMove("a/b", "")).toBe(true);
    expect(canMove("a/b", "a")).toBe(false);
    expect(canMove("a", "a/b")).toBe(false);
    expect(canMove("a", "a")).toBe(false);
    expect(canMove("a", "ab")).toBe(true);
  });
});

describe("difference", () => {
  const apply = (before: string, after: string) => {
    const d = difference(before, after);
    return d ? before.slice(0, d.from) + d.insert + before.slice(d.to) : before;
  };
  it("finds the stretch that changed", () => {
    expect(difference("same", "same")).toBeNull();
    expect(difference("abc", "abXc")).toEqual({ from: 2, to: 2, insert: "X" });
    for (const [a, b] of [
      ["", "x"],
      ["x", ""],
      ["aaa", "aa"],
      ["one two", "one 2 two"],
      ["a😀b", "a😁b"],
      ["😀", "😀😀"],
    ] as const) {
      expect(apply(a, b)).toBe(b);
    }
  });
  it("never cuts an emoji in half", () => {
    expect(difference("a😀b", "a😁b")).toEqual({ from: 1, to: 3, insert: "😁" });
  });
});

describe("quick add", () => {
  it("guesses from the time in the line", () => {
    expect(likely(null)).toBe("note");
    expect(likely({ start: null })).toBe("note");
    expect(likely({ start: "2026-12-20" })).toBe("todo");
    expect(likely({ start: "2026-12-20T13:00" })).toBe("event");
  });
});

describe("projects", () => {
  it("puts what is under way first and leaves out what is finished, in Notion's words too", () => {
    const project = (path: string, status = "") => row(path, { project: true, status });
    const rows = [
      project("projects/a", "someday"),
      project("projects/b", "Done"),
      project("projects/c", "In progress"),
      project("projects/d"),
      project("projects/e", "archived"),
      project("projects/f", "active"),
      row("notes/g"),
    ];
    expect(openProjects(rows).map((r) => r.path)).toEqual([
      "projects/c",
      "projects/f",
      "projects/a",
      "projects/d",
    ]);
  });
});
