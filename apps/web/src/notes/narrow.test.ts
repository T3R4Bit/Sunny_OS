import { describe, expect, it } from "vitest";
import {
  chipsOf,
  type Info,
  merged,
  NO_NARROW,
  narrowed,
  narrowing,
  pickedValues,
  type Row,
} from "./database";

const info: Info = {
  columns: [
    { name: "Cuisine", kind: "select", options: ["Italian", "Mexican", "Asian"] },
    { name: "Tags", kind: "multi", options: ["Favorite", "Quick", "Vegan"] },
    { name: "Servings", kind: "number", options: [] },
  ],
  views: [],
};
const row = (title: string, props: Row["props"] = {}, summary = ""): Row => ({
  path: `Recipes/${title}`,
  title,
  icon: "",
  summary,
  props,
  created_at: "2026-12-01",
  updated_at: "2026-12-01",
});
const rows = [
  row("Steak Tacos", { Cuisine: "Mexican", Tags: ["Favorite", "Quick"] }),
  row("Ramen Broth", { Cuisine: "Asian", Tags: ["Quick"] }, "Rich chicken broth"),
  row("Lasagna", { Cuisine: "Italian", Tags: ["Favorite"] }),
  row("Toast", { Tags: ["Quick", "Brunch"] }),
];

describe("chips", () => {
  it("offers the choices some row has, in the column's order, then the others", () => {
    const chips = chipsOf(rows, info);
    expect(chips.map((c) => [c.column.name, c.values])).toEqual([
      ["Cuisine", ["Italian", "Mexican", "Asian"]],
      ["Tags", ["Favorite", "Quick", "Brunch"]],
    ]);
  });

  it("offers nothing for a column no row has a value in", () => {
    expect(chipsOf([row("Plain")], info)).toEqual([]);
  });
});

describe("narrowing", () => {
  const names = (picked: Record<string, string[]>, text = "") =>
    narrowed(rows, info, { text, picked }).map((r) => r.title);

  it("needs every picked tag of a multi-select", () => {
    expect(names({ Tags: ["Quick"] })).toEqual(["Steak Tacos", "Ramen Broth", "Toast"]);
    expect(names({ Tags: ["Quick", "Favorite"] })).toEqual(["Steak Tacos"]);
  });

  it("needs one of the picked choices of a select", () => {
    expect(names({ Cuisine: ["Asian", "Italian"] })).toEqual(["Ramen Broth", "Lasagna"]);
  });

  it("searches the name, the first line and the cells, every word", () => {
    expect(names({}, "chicken")).toEqual(["Ramen Broth"]);
    expect(names({}, "mexican tacos")).toEqual(["Steak Tacos"]);
    expect(names({ Tags: ["Favorite"] }, "lasagna")).toEqual(["Lasagna"]);
  });

  it("leaves the rows alone with nothing picked", () => {
    expect(narrowed(rows, info, NO_NARROW)).toBe(rows);
    expect(narrowing(NO_NARROW)).toBe(false);
    expect(narrowing({ text: "", picked: { Tags: [] } })).toBe(false);
    expect(narrowing({ text: " x", picked: {} })).toBe(true);
  });

  it("gives a new row the picked choices, so it stays in sight", () => {
    expect(
      pickedValues(info, { text: "", picked: { Tags: ["Quick"], Cuisine: ["Asian"] } }),
    ).toEqual({ Tags: ["Quick"], Cuisine: "Asian" });
    // Two cuisines cannot both be a row's.
    expect(pickedValues(info, { text: "", picked: { Cuisine: ["Asian", "Italian"] } })).toEqual({});
  });

  it("adds picked tags to those a view's filters give a new row, rather than replacing them", () => {
    const view = { Tags: ["Favorite"], Cuisine: "Mexican" };
    const picked = pickedValues(info, { text: "", picked: { Tags: ["Quick", "favorite"] } });
    expect(merged(info, view, picked, { Cuisine: "Asian" })).toEqual({
      Tags: ["Favorite", "Quick"],
      Cuisine: "Asian",
    });
    expect(merged(info, { Tags: "Vegan" }, { Tags: ["Quick"] })).toEqual({
      Tags: ["Vegan", "Quick"],
    });
  });
});
