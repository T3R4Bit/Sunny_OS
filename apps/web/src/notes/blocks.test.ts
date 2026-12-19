import { describe, expect, it } from "vitest";
import {
  blockAt,
  blocks,
  countWords,
  duplicateBlock,
  kindOf,
  moveBlock,
  outline,
  readButton,
  readColumns,
  readTable,
  removeBlock,
  sectionOf,
  turnInto,
  writeColumns,
  writeTable,
} from "./blocks";

const PAGE = `# Title

First line
still first

- one
  - nested
- two

> [!note] Careful
> here

\`\`\`sh
# not a heading

ls
\`\`\`

| a | b |
| --- | --- |
| 1 | 2 |

---`.split("\n");

const text = (lines: string[]) => lines.join("\n");
const span = (lines: string[], word: string) =>
  blockAt(
    lines,
    lines.findIndex((l) => l.includes(word)),
  )!;

describe("blocks", () => {
  it("finds each block of a page", () => {
    expect(blocks(PAGE).map((b) => PAGE.slice(b.from, b.to + 1).length)).toEqual([
      1, 2, 2, 1, 2, 5, 3, 1,
    ]);
    expect(blockAt(PAGE, 1)).toBeNull();
  });

  it("knows their kinds", () => {
    const kinds = blocks(PAGE).map((b) => kindOf(PAGE, b));
    expect(kinds.slice(0, 6)).toEqual(["h1", "text", "bullet", "bullet", "callout", "code"]);
    expect(kindOf(["- [x] a"], { from: 0, to: 0 })).toBe("todo");
    expect(kindOf(["1. a"], { from: 0, to: 0 })).toBe("number");
  });

  it("moves a block and parts it from its neighbours", () => {
    const lines = "a\n\nb\n\nc".split("\n");
    expect(text(moveBlock(lines, span(lines, "a"), 4))).toBe("b\n\na\n\nc");
    expect(text(moveBlock(lines, span(lines, "a"), 5))).toBe("b\n\nc\n\na");
    expect(text(moveBlock(lines, span(lines, "c"), 0))).toBe("c\n\na\n\nb");
    expect(moveBlock(lines, span(lines, "b"), 3)).toBe(lines);
  });

  it("keeps list items together, and their nested items with them", () => {
    const lines = "- one\n  - under\n- two\n- three".split("\n");
    expect(text(moveBlock(lines, span(lines, "one"), 4))).toBe("- two\n- three\n- one\n  - under");
    expect(text(moveBlock(lines, span(lines, "three"), 0))).toBe(
      "- three\n- one\n  - under\n- two",
    );
    const mixed = "text\n\n- one\n- two".split("\n");
    expect(text(moveBlock(mixed, span(mixed, "text"), 3))).toBe("- one\n\ntext\n\n- two");
  });

  it("never loses a line, wherever a block goes", () => {
    const words = (lines: string[]) => lines.filter((l) => l.trim()).sort();
    for (const block of blocks(PAGE)) {
      for (let to = 0; to <= PAGE.length; to++) {
        const inside = blocks(PAGE).some((b) => b.from < to && to <= b.to);
        if (!inside) expect(words(moveBlock(PAGE, block, to))).toEqual(words(PAGE));
      }
    }
  });

  it("copies and removes", () => {
    const lines = "a\n\nb".split("\n");
    expect(text(duplicateBlock(lines, span(lines, "a")))).toBe("a\n\na\n\nb");
    expect(text(removeBlock(lines, span(lines, "a")))).toBe("b");
    const list = "- a\n- b".split("\n");
    expect(text(duplicateBlock(list, span(list, "a")))).toBe("- a\n- a\n- b");
  });

  it("turns one kind into another and back", () => {
    const one = (line: string, kind: Parameters<typeof turnInto>[2]) =>
      text(turnInto(line.split("\n"), { from: 0, to: line.split("\n").length - 1 }, kind));
    expect(one("Hello", "h2")).toBe("## Hello");
    expect(one("## Hello", "todo")).toBe("- [ ] Hello");
    expect(one("- [x] Hello", "text")).toBe("Hello");
    expect(one("  - Hello\n    - under", "todo")).toBe("  - [ ] Hello\n    - under");
    expect(one("a\nb", "callout")).toBe("> [!note] a\n> b");
    expect(one("> [!note] a\n> b", "toggle")).toBe("> [!toggle]+ a\n> b");
    expect(one("> [!toggle]- a\n> b", "text")).toBe("a\nb");
    expect(one("a\nb", "code")).toBe("```\na\nb\n```");
    expect(one("```js\na\nb\n```", "text")).toBe("a\nb");
  });
});

describe("tables", () => {
  it("reads and writes cells, with bars inside them", () => {
    const cells = readTable("| a | b |\n|:--|--:|\n| 1 \\| 2 |  |");
    expect(cells).toEqual([
      ["a", "b"],
      ["1 | 2", ""],
    ]);
    expect(writeTable(cells)).toBe("| a | b |\n| --- | --- |\n| 1 \\| 2 |  |");
    expect(readTable(writeTable(cells))).toEqual(cells);
    expect(writeTable([["a"], ["b", "c"]])).toBe("| a |  |\n| --- | --- |\n| b | c |");
  });
});

describe("outline and counts", () => {
  it("lists headings outside code", () => {
    expect(outline(PAGE)).toEqual([{ text: "Title", level: 1, line: 0 }]);
    expect(outline(["## **Bold** [[Page]]"])[0]!.text).toBe("Bold Page");
  });
  it("counts words without the properties", () => {
    expect(countWords("---\na: b c d\n---\nIt's two-part, 3 wörter")).toBe(4);
    expect(countWords("日本語 text")).toBe(4);
    expect(countWords("")).toBe(0);
  });
});

describe("columns", () => {
  const text = "> [!columns]\n> One\n>\n> - a\n> ***\n> > quoted\n> ***";
  it("are read and written back as they were", () => {
    expect(readColumns(text)).toEqual(["One\n\n- a", "> quoted", ""]);
    expect(writeColumns(["One\n\n- a", "> quoted"])).toBe(
      "> [!columns]\n> One\n>\n> - a\n> ***\n> > quoted",
    );
    expect(readColumns(writeColumns(["", ""]))).toEqual(["", ""]);
  });
  it("are one block", () => {
    expect(blocks(`${text}\n\nAfter`.split("\n"))).toHaveLength(2);
  });
});

describe("sections", () => {
  const page = "---\na: b\n---\nTop\n\n## Plan\nOne\n\n### Detail\nTwo\n\n## Next\nThree\n";
  it("give a whole page without its properties, or what is under a heading", () => {
    expect(sectionOf(page)).toMatch(/^Top/);
    expect(sectionOf(page, "plan")).toBe("One\n\n### Detail\nTwo");
    expect(sectionOf(page, "Next")).toBe("Three");
    expect(sectionOf(page, "Gone")).toBeNull();
  });
});

describe("button blocks", () => {
  it("say what a button does", () => {
    const block = (...lines: string[]) => ["```button", ...lines, "```"].join("\n");
    expect(readButton(block("label: Add", "add: - [ ] a: b\\n- [ ] c"))).toEqual({
      label: "Add",
      add: "- [ ] a: b\n- [ ] c",
    });
    expect(readButton(block("page: notes", "template: templates/Trip", "title: "))).toEqual({
      label: "Button",
      page: "notes",
      template: "templates/Trip",
    });
  });
});

describe("an equation over several lines", () => {
  it("is one block, also with a blank line in it", () => {
    expect(blocks(["$$", "a", "", "b", "$$", "", "Text"])).toEqual([
      { from: 0, to: 4 },
      { from: 6, to: 6 },
    ]);
  });
});
