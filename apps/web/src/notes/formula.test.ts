import { describe, expect, it, vi } from "vitest";
import { evaluate, FormulaError, parse, type Result } from "./formula";

const COLUMNS: Record<string, Result> = {
  Price: 12.5,
  Count: 4,
  Done: true,
  Name: "Sails",
  Tags: ["a", "b"],
  Due: "2026-12-18",
  At: "2026-12-18T15:30",
  None: null,
};
const work = (source: string) =>
  evaluate(parse(source), (name) => {
    if (!(name in COLUMNS)) throw new FormulaError(`There is no column called ${name}.`);
    return COLUMNS[name]!;
  });

describe("formulas", () => {
  it.each<[string, Result]>([
    ['prop("Price") * prop("Count")', 50],
    ["1 + 2 * 3 - 4 / 2", 5],
    ["(1 + 2) * 3", 9],
    ["2 ^ 3 ^ 2", 512],
    ["-2 ^ 2", -4],
    ["10 % 4", 2],
    ["1 / 0", null],
    ['"Total: " + 3', "Total: 3"],
    ['if(prop("Done"), "Yes", "No")', "Yes"],
    ['prop("Count") > 3 and not empty(prop("Name")) ? "big" : "small"', "big"],
    ["false ? 1 : true ? 2 : 3", 2],
    ['ifs(false, 1, prop("Count") == 4, 2, 3)', 2],
    ['prop("Name").length()', 5],
    ['prop("Name").upper().concat("!")', "SAILS!"],
    ['contains(prop("Tags"), "b")', true],
    ['prop("Tags").join(" / ")', "a / b"],
    ['length(prop("Tags"))', 2],
    ["round(3.14159, 2)", 3.14],
    ["max(1, [4, 2], 3)", 4],
    ["mean([1, 2, 3])", 2],
    ['empty(prop("None"))', true],
    ['prop("None") + 1', 1],
    ['prop("None") > 1', false],
    ["\"a\" == 'a'", true],
    ['replaceAll("a.b.c", ".", "-")', "a-b-c"],
    ['replace("a", "a", "$&$&")', "$&$&"],
    ['substring("Sails", 1, 3)', "ai"],
    ["0.1 + 0.2 == 0.3 or true", true],
  ])("%s", (source, expected) => {
    const found = work(source);
    if (typeof expected === "number") expect(found).toBeCloseTo(expected, 8);
    else expect(found).toEqual(expected);
  });

  it.each<[string, Result]>([
    ['dateAdd(prop("Due"), 3, "days")', "2026-12-21"],
    ['dateAdd("2026-01-31", 1, "month")', "2026-02-28"],
    ['dateSubtract(prop("At"), 2, "hours")', "2026-12-18T13:30"],
    ['dateBetween("2026-12-25", prop("Due"), "days")', 7],
    ['dateBetween("2026-03-01", "2026-01-31", "months")', 1],
    ['dateBetween("2025-12-19", prop("Due"), "years")', 0],
    ['formatDate(prop("At"), "dddd, MMM D, YYYY [at] h:mm A")', "Friday, Dec 18, 2026 at 3:30 PM"],
    ['prop("Due") < "2027-01-01"', true],
    ['day(prop("Due"))', 5],
    ['dateAdd(prop("None"), 1, "days")', null],
  ])("%s", (source, expected) => expect(work(source)).toEqual(expected));

  it("knows today by the clock on the wall", () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 18, 23, 30) });
    expect(work("today()")).toBe("2026-12-18");
    expect(work('dateBetween("2026-12-20", today(), "days")')).toBe(2);
    vi.useRealTimers();
  });

  it.each([
    ["", "The formula is empty."],
    ["1 +", "Something is missing at the end."],
    ["(1", 'Expected ")" at the end.'],
    ["Price * 2", 'Price is not known. A column is written prop("Price").'],
    ['prop("Gone")', "There is no column called Gone."],
    ["nothing(1)", "There is no function called nothing."],
    ["constructor(1)", "There is no function called constructor."],
    ["round()", "round takes 1 to 2 between its brackets."],
    ['"a" * 2', '"a" is not a number.'],
    [
      'dateAdd(prop("Due"), 1, "moons")',
      '"moons" is not a unit. Use "days", "months" or the like.',
    ],
    ["1 2", '"2" is not expected there.'],
    ["#", 'Cannot read "#".'],
    ["(".repeat(200), "This formula is nested too deep."],
  ])("says what is wrong with %s", (source, message) => {
    expect(() => work(source)).toThrow(message);
  });

  it("cannot be made to grow without end", () => {
    expect((work('repeat("ab", 999999999)') as string).length).toBe(2000);
  });
});
