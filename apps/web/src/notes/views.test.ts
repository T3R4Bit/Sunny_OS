import { describe, expect, it } from "vitest";
import { viewOf } from "./views";

describe("views of the Workspace tab", () => {
  it("are told from pages and from the rest of the app by their address", () => {
    expect(viewOf("/calendar")?.title).toBe("Calendar");
    expect(viewOf("/projects/default/sunny-os")?.title).toBe("Projects");
    expect(viewOf("/workspace/projects/Boat")).toBeUndefined();
    expect(viewOf("/projectsomething")).toBeUndefined();
    expect(viewOf("/")).toBeUndefined();
  });
});
