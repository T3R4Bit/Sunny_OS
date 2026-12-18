import { describe, expect, it } from "vitest";
import {
  asNumber,
  type Filter,
  type Info,
  lanes,
  type Row,
  shownRows,
  starting,
  total,
  type Value,
  type View,
} from "./database";

const info: Info = {
  columns: [
    { name: "Status", kind: "select", options: ["To read", "Reading", "Done"] },
    { name: "Pages", kind: "number", options: [] },
    { name: "Tags", kind: "multi", options: ["a", "b"] },
    { name: "Owned", kind: "checkbox", options: [] },
    { name: "Due", kind: "date", options: [] },
  ],
  views: [],
};
const view = (more: Partial<View> = {}): View =>
  ({ name: "v", kind: "table", group: "", date: "", sort: "", descending: false, ...more }) as View;
const row = (title: string, props: Record<string, Value> = {}, at = "2026-12-01"): Row => ({
  path: `Books/${title}`,
  title,
  icon: "",
  summary: "",
  props,
  created_at: `${at}T00:00:00+00:00`,
  updated_at: `${at}T00:00:00+00:00`,
});
const ROWS = [
  row("Dune", { Status: "Done", Pages: "612", Tags: ["a"], Owned: "true", Due: "2026-12-20" }),
  row("Emma", { Status: "To read", Pages: "1,036", Tags: ["a", "b"] }),
  row("Ulysses", { Pages: "730 pages", Due: "2026-11-02" }),
  row("Kim", { Status: "Borrowed" }),
];
const names = (rows: Row[]) => rows.map((r) => r.title);
const only = (column: string, op: Filter["op"], value = "") =>
  names(shownRows(ROWS, info, view({ filters: [{ column, op, value }] })));

describe("database views", () => {
  it("filters by text, choice, number, date and checkbox", () => {
    expect(only("Status", "is", "Done")).toEqual(["Dune"]);
    expect(only("Status", "is not", "Done")).toEqual(["Emma", "Ulysses", "Kim"]);
    expect(only("Tags", "is", "b")).toEqual(["Emma"]);
    expect(only("Name", "contains", "U")).toEqual(["Dune", "Ulysses"]);
    expect(only("Pages", "more than", "700")).toEqual(["Emma", "Ulysses"]);
    expect(only("Due", "before", "2026-12-01")).toEqual(["Ulysses"]);
    expect(only("Due", "is empty")).toEqual(["Emma", "Kim"]);
    expect(only("Owned", "is", "true")).toEqual(["Dune"]);
    expect(only("Owned", "is", "false")).toEqual(["Emma", "Ulysses", "Kim"]);
  });

  it("sorts choices in their own order and puts empty cells last either way", () => {
    const sorted = (sort: string, descending = false) =>
      names(shownRows(ROWS, info, view({ sort, descending })));
    expect(sorted("Status")).toEqual(["Emma", "Dune", "Kim", "Ulysses"]);
    expect(sorted("Pages")).toEqual(["Dune", "Ulysses", "Emma", "Kim"]);
    expect(sorted("Pages", true)).toEqual(["Emma", "Ulysses", "Dune", "Kim"]);
    expect(sorted("Name", true)).toEqual(["Ulysses", "Kim", "Emma", "Dune"]);
  });

  it("makes lanes from the choices, from unknown values and from none", () => {
    expect(lanes(ROWS, info, "Status").map((l) => [l.value, names(l.rows)])).toEqual([
      ["To read", ["Emma"]],
      ["Reading", []],
      ["Done", ["Dune"]],
      ["Borrowed", ["Kim"]],
      ["", ["Ulysses"]],
    ]);
  });

  it("adds up a column", () => {
    const [status, pages, , owned, due] = info.columns!;
    expect(total(ROWS, pages!, "sum")).toBe("2378");
    expect(total(ROWS, pages!, "average")).toBe("792.67");
    expect(total(ROWS, status!, "filled")).toBe("3 of 4");
    expect(total(ROWS, owned!, "filled")).toBe("1 of 4");
    expect(total(ROWS, due!, "least")).toBe("2026-11-02");
    expect(total([], pages!, "sum")).toBe("");
    expect(asNumber("-1,234.5")).toBe(-1234.5);
    expect(asNumber("about 3")).toBeNull();
  });

  it("gives a new row what its view and lane ask for", () => {
    const board = view({
      group: "Status",
      filters: [
        { column: "Tags", op: "is", value: "a" },
        { column: "Pages", op: "more than", value: "5" },
      ],
    });
    expect(starting(board, info, "Reading")).toEqual({ Tags: ["a"], Status: "Reading" });
    expect(starting(view(), info)).toEqual({});
  });
});
