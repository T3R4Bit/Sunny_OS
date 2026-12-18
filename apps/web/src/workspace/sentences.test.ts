import { describe, expect, it } from "vitest";
import { cut } from "./sentences";

/** What is said when a reply arrives a few characters at a time. */
function streamed(text: string, step = 3): string[] {
  const said: string[] = [];
  let at = 0;
  for (let i = step; i < text.length + step; i += step) {
    const { pieces, next } = cut(text.slice(0, i), at, false);
    said.push(...pieces);
    at = next;
  }
  said.push(...cut(text, at, true).pieces);
  return said;
}

const plain = (pieces: string[]) => pieces.join(" ").replace(/\s+/g, " ").trim();

describe("cut", () => {
  it("says a sentence as soon as the next one starts", () => {
    expect(cut("Rain after 15:00. ", 0, false)).toEqual({ pieces: [], next: 0 });
    expect(cut("Rain after 15:00. T", 0, false)).toEqual({
      pieces: ["Rain after 15:00."],
      next: 17,
    });
  });

  it("goes on from where it stopped, and says the rest at the end", () => {
    const text = "One here. Two there. And a tail";
    const first = cut(text.slice(0, 12), 0, false);
    expect(first.pieces).toEqual(["One here."]);
    const then = cut(text, first.next, true);
    expect(plain(then.pieces)).toBe("Two there. And a tail");
    expect(then.next).toBe(text.length);
  });

  it.each([
    "Ask Dr. Reyes, e.g. on Monday. Then call.",
    "It costs 3.50 at J. Smith. Go early.",
    "1. Open Settings\n2. Press Save",
    "Use approx. five. Not six.",
  ])("does not stop at a full stop inside a sentence: %s", (text) => {
    const first = streamed(text)[0]!;
    expect(first).not.toMatch(/(?:Dr|e\.g|J|approx|^\d)\.$/);
  });

  it("keeps a wrapped line together and ends at a list item or heading", () => {
    expect(streamed("A line that\nwraps on. Next")).toEqual(["A line that\nwraps on.", "Next"]);
    expect(streamed("# Today\nThree events\n- one\n- two")).toEqual([
      "# Today",
      "Three events",
      "- one",
      "- two",
    ]);
  });

  it("names code and tables instead of sending them, once they are whole", () => {
    const code = "Run this:\n\n```sh\nrm. It. All.\n```\n\nThen rest.";
    expect(cut(code.slice(0, 25), 0, false).pieces).toEqual(["Run this:"]);
    expect(streamed(code)).toEqual(["Run this:", "```\n```", "Then rest."]);
    expect(streamed("```\nnever closed")).toEqual(["```\n```"]);
    const table = "Totals:\n\n| a | b |\n| - | - |\n| 1. | 2 |\n\nEnd.";
    expect(streamed(table)).toEqual(["Totals:", "| |\n| - |", "End."]);
  });

  it("knows code and tables inside a quote or a list item", () => {
    const code = "```\n```";
    for (const step of [1, 3, 1000]) {
      const said = (text: string) => streamed(text, step);
      expect(said("> Try:\n> ```js\n> const x. = 5;\n> ```\n> Then go.")).toEqual([
        "> Try:",
        code,
        "> Then go.",
      ]);
      expect(said("> ```js\n> let x. = 5;\nOutside now.")).toEqual([code, "Outside now."]);
      expect(said("1. ```sh\n   rm. it\n   ```\n2. Rest")).toEqual([code, "2. Rest"]);
      expect(said("> | a | b |\n> | - | - |\n> | 1. | 2 |\n\nEnd.")).toEqual([
        "| |\n| - |",
        "End.",
      ]);
      expect(plain(said("```x``` is short. Go on."))).toBe("```x``` is short. Go on.");
    }
  });

  it("gives short sentences together once the first has started", () => {
    const text = "First one. Second one. Third one. Fourth one.";
    expect(cut(text, 0, true).pieces).toEqual(["First one.", "Second one. Third one. Fourth one."]);
  });

  it("breaks up something too long to say at once", () => {
    const long = `${"word ".repeat(150)}and then, ${"more ".repeat(150)}end`;
    for (const pieces of [cut(long, 0, true).pieces, streamed(long, 40)]) {
      expect(Math.max(...pieces.map((piece) => piece.length))).toBeLessThanOrEqual(500);
      expect(plain(pieces)).toBe(plain([long]));
    }
  });

  it("loses no words, however the reply arrives", () => {
    const text =
      "Good. I looked at **three** things! The first:\n\n- a list. With two sentences.\n- another\n\n" +
      'She said "go." Then he left... Really? Yes (truly.) And so on\nover a line.\n\n## Last\nDone.';
    for (const step of [1, 2, 5, 17, 1000]) expect(plain(streamed(text, step))).toBe(plain([text]));
  });

  it("says nothing of nothing", () => {
    expect(cut("", 0, true)).toEqual({ pieces: [], next: 0 });
    expect(cut(" \n\n", 0, true).pieces).toEqual([]);
  });
});
