import { describe, expect, it } from "vitest";
import { ingredientsOf, inSends } from "./recipes";

describe("ingredients", () => {
  it("reads the list under the Ingredients heading, up to the next heading", () => {
    const text = [
      "---",
      "Cuisine: Asian",
      "---",
      "Simmer it.",
      "",
      "## Ingredients",
      "",
      "- 4 cups chicken broth",
      "- [ ] 2 cloves **garlic**, smashed",
      "* 1 tsp [[Sesame oil]]",
      "1. 1-inch piece ginger",
      "-",
      "## Steps",
      "",
      "1. Simmer for 20 minutes",
    ].join("\n");
    expect(ingredientsOf(text)).toEqual([
      "4 cups chicken broth",
      "2 cloves garlic",
      "1 tsp Sesame oil",
      "1-inch piece ginger",
    ]);
  });

  it("reads a property from Notion when the page has no such heading", () => {
    const notion = "- 4 cups chicken broth<br />- 1 cup water<br />- ½ tsp salt";
    expect(ingredientsOf("Nothing here.", notion)).toEqual([
      "4 cups chicken broth",
      "1 cup water",
      "½ tsp salt",
    ]);
    expect(ingredientsOf("# Ingredients\n\n- egg\n- Egg\n", "milk")).toEqual(["egg"]);
  });

  it("finds nothing in a page that is not a recipe", () => {
    expect(ingredientsOf("# Notes\n\n- one\n")).toEqual([]);
  });

  it("sends the list in parts the shopping list takes", () => {
    const items = Array.from({ length: 30 }, (_, i) => `item number ${i} ${"x".repeat(20)}`);
    const sends = inSends(items);
    expect(sends.length).toBeGreaterThan(1);
    expect(sends.every((s) => s.length <= 500)).toBe(true);
    expect(sends.join("\n").split("\n")).toEqual(items);
  });
});
