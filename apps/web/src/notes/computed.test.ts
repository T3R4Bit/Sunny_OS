import { describe, expect, it } from "vitest";
import { filled, type Related, rollup, WRONG, worked } from "./computed";
import { type Column, type Info, type Row, shownRows, total, type View } from "./database";
import { words } from "./formula";

const row = (title: string, props: Row["props"]): Row => ({
  path: `Boats/${title}`,
  title,
  icon: "",
  summary: "",
  props,
  created_at: "2026-12-01T12:00:00Z",
  updated_at: "2026-12-02T12:00:00Z",
});
const column = (name: string, kind: Column["kind"], more: Partial<Column> = {}): Column => ({
  name,
  kind,
  options: [],
  formula: "",
  relation: "",
  target: "",
  show: "list",
  ...more,
});

const related: Related = {
  "Parts/Sail": { title: "Sail", props: { Cost: "40", Ready: "true", Due: "2026-12-20" } },
  Rope: { title: "Rope", props: { Cost: "$2.50", Due: "2026-12-10", Tags: ["a", "b"] } },
};
const one = row("One", { Needs: ["Parts/Sail", "Rope", "Gone"], Count: "3", Paid: "true" });

describe("rollups", () => {
  it.each<[Partial<Column>, string | string[]]>([
    [{}, ["Sail", "Rope", "Gone"]],
    [{ show: "count" }, "3"],
    [{ target: "Cost" }, ["40", "$2.50"]],
    [{ target: "Count", show: "sum" }, ""],
    [{ target: "Due", show: "least" }, "2026-12-10"],
    [{ target: "Due", show: "most" }, "2026-12-20"],
    [{ target: "Ready", show: "ticked" }, "33%"],
    [{ target: "Tags" }, ["a", "b"]],
  ])("%o", (more, expected) => {
    expect(rollup(one, column("R", "rollup", { relation: "Needs", ...more }), related)).toEqual(
      expected,
    );
  });

  it("adds up numbers", () => {
    const parts: Related = {
      a: { title: "a", props: { Cost: "40" } },
      b: { title: "b", props: { Cost: "2.50" } },
    };
    const held = row("x", { Needs: ["a", "b"] });
    const of = (show: Column["show"]) =>
      rollup(held, column("R", "rollup", { relation: "Needs", target: "Cost", show }), parts);
    expect([of("sum"), of("average"), of("least"), of("most")]).toEqual([
      "42.5",
      "21.25",
      "2.5",
      "40",
    ]);
  });
});

describe("formula columns", () => {
  const info: Info = {
    columns: [
      column("Needs", "page"),
      column("Count", "number"),
      column("Paid", "checkbox"),
      column("Parts", "rollup", { relation: "Needs", show: "count" }),
      column("Twice", "formula", { formula: 'prop("Parts") * 2 + prop("Count")' }),
      column("Next", "formula", { formula: 'prop("Twice") + 1' }),
      column("State", "formula", { formula: 'prop("Paid") ? "Paid" : "Open"' }),
      column("Loop", "formula", { formula: 'prop("Loop")' }),
    ],
    views: [],
  };

  it("read typed cells, rollups and one another", () => {
    const [made] = filled([one], info, related);
    expect(made!.props).toMatchObject({
      Parts: "3",
      Twice: "9",
      Next: "10",
      State: "Paid",
      Loop: WRONG,
    });
    const loop = info.columns!.find((c) => c.name === "Loop")!;
    expect(() => worked(one, loop, info, related)).toThrow("Loop depends on itself.");
  });

  it("are sorted as numbers, filtered and added up like any other column", () => {
    const rows = filled(
      [one, row("Two", { Count: "100" }), row("Three", { Count: "20" })],
      info,
      related,
    );
    const view = {
      name: "Table",
      kind: "table",
      sort: "Twice",
      filters: [{ column: "Twice", op: "more than", value: "1" }],
    } as View;
    expect(shownRows(rows, info, view).map((r) => r.props.Twice)).toEqual(["9", "20", "100"]);
    expect(total(rows, info.columns![4]!, "sum")).toBe("129");
  });

  it("shows numbers without the noise of binary fractions", () => {
    expect(words(0.1 + 0.2)).toBe("0.3");
  });
});
