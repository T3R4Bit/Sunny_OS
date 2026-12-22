import { describe, expect, it } from "vitest";
import { added, layoutOf, placed, removed, renamed, sections, shifted, taken } from "./categories";
import { buildTree, type PageRow } from "./model";

const page = (path: string, category = "", parent = ""): PageRow =>
  ({ path, title: path.split("/").pop(), parent, category }) as PageRow;

const rows = [
  page("Recipes", "Food"),
  page("Recipes/Tacos", "", "Recipes"),
  page("KSU", "School"),
  page("Inbox"),
  page("Shopping list", "Food"),
];

describe("categories", () => {
  it("splits the top of the tree by category, in their order, then the rest", () => {
    const split = sections(buildTree(rows), ["School", "Food", "Empty"]);
    expect(split.map((s) => [s.name, s.nodes.map((n) => n.row.path)])).toEqual([
      ["School", ["KSU"]],
      ["Food", ["Recipes", "Shopping list"]],
      ["Empty", []],
      ["", ["Inbox"]],
    ]);
    // What is inside a page stays with it.
    expect(split[1]!.nodes[0]!.children.map((n) => n.row.path)).toEqual(["Recipes/Tacos"]);
  });

  it("lists a page whose category is gone with the rest", () => {
    const split = sections(buildTree([page("Old", "Gone")]), []);
    expect(split).toEqual([{ name: "", nodes: [expect.objectContaining({})] }]);
  });

  it("moves a page from one category to another, or out of all", () => {
    const layout = layoutOf(rows, ["Food", "School"]);
    expect(layout).toEqual([
      { name: "Food", pages: ["Recipes", "Shopping list"] },
      { name: "School", pages: ["KSU"] },
    ]);
    expect(placed(layout, "recipes", "School")).toEqual([
      { name: "Food", pages: ["Shopping list"] },
      { name: "School", pages: ["KSU", "recipes"] },
    ]);
    expect(placed(layout, "KSU", "")[1]).toEqual({ name: "School", pages: [] });
    expect(placed(layout, "Inbox", " Notes ").at(-1)).toEqual({ name: "Notes", pages: ["Inbox"] });
  });

  it("adds, renames, removes and reorders categories", () => {
    const layout = layoutOf(rows, ["Food", "School"]);
    expect(taken(layout, " food ")).toBe(true);
    expect(taken(layout, "Food", "Food")).toBe(false);
    expect(added(layout, "food")).toBe(layout);
    expect(added(layout, " Music ").at(-1)).toEqual({ name: "Music", pages: [] });
    expect(renamed(layout, "Food", "Kitchen")[0]!.name).toBe("Kitchen");
    expect(removed(layout, "Food").map((c) => c.name)).toEqual(["School"]);
    expect(shifted(layout, "School", -1).map((c) => c.name)).toEqual(["School", "Food"]);
    expect(shifted(layout, "School", 1)).toBe(layout);
  });
});
