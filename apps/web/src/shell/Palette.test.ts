import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/core", () => ({ api: {}, store: {}, useApp: () => undefined }));
vi.mock("../lib/platform", () => ({ isDesktop: false }));
vi.mock("../lib/router", () => ({ navigate: () => {} }));

const { askCommand, baseCommands, matches } = await import("./Palette");

describe("command palette", () => {
  it("reaches every page and gives each command its own id", () => {
    const commands = baseCommands();
    const titles = commands.map((c) => c.title);
    for (const page of [
      "Dashboard",
      "Debrief",
      "Observer",
      "Ask",
      "To-dos",
      "Alarms",
      "Projects",
      "Money",
      "Health",
      "Chats",
      "Settings",
      "Kiosk view",
    ]) {
      expect(titles).toContain(page);
    }
    expect(new Set(commands.map((c) => c.id)).size).toBe(commands.length);
  });

  it("offers to ask only with the chat scope", () => {
    expect(askCommand("is mail connected")).toMatchObject({
      title: "Ask Sunny: is mail connected",
      scope: "chat",
    });
  });

  it("matches every word in any order", () => {
    expect(matches("New session in homelab Action", "homelab new")).toBe(true);
    expect(matches("Money Page", "health")).toBe(false);
  });
});
