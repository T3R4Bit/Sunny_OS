import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/core", () => ({ api: {}, useApp: () => undefined }));
const { rolledUp } = await import("./useDatabase");
type Data = Parameters<typeof rolledUp>[0];

describe("the pages a database's rollups read", () => {
  it("are those its relation columns name, wherever they are", () => {
    const row = (props: Data["rows"][number]["props"]) => ({ props }) as Data["rows"][number];
    const data = {
      info: {
        columns: [
          { name: "Needs", kind: "page" },
          { name: "Maker", kind: "page" },
          { name: "Price", kind: "rollup", relation: "Needs" },
        ],
        views: [],
      },
      rows: [
        row({ Needs: ["Parts/Sail", "Rope"], Maker: "People/Ana" }),
        row({ Needs: "Mast" }),
        row({}),
      ],
    } as Data;
    expect([...rolledUp(data)]).toEqual(["sail", "rope", "mast"]);
    expect(rolledUp({ ...data, info: { columns: [], views: [] } }).size).toBe(0);
  });
});
