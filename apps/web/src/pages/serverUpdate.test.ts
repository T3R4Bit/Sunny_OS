import { describe, expect, it } from "vitest";
import { outcome, seconds, tone, type UpdateRun } from "./serverUpdate";

const run = (status: UpdateRun["status"], error = ""): UpdateRun => ({
  started_at: "2026-12-13T04:30:00+00:00",
  finished_at: "2026-12-13T04:31:05+00:00",
  status,
  from_version: "0.1.8",
  to_version: "0.1.9",
  pull_s: 5,
  restart_s: 31,
  boot_s: 22.4,
  revert_s: null,
  total_s: 65,
  error,
});

describe("server update words", () => {
  it("says what happened", () => {
    expect(outcome(run("updated"))).toBe("Updated from 0.1.8 to 0.1.9.");
    expect(outcome(run("reverted", "not healthy within 300 s"))).toBe(
      "0.1.9 failed (not healthy within 300 s). Back on 0.1.8.",
    );
    expect(outcome(run("error", "docker pull -q failed: denied"))).toBe(
      "Stopped: docker pull -q failed: denied",
    );
  });

  it("gives failures a warning or danger tone", () => {
    expect(tone(run("updated"))).toBe("ok");
    expect(tone(run("reverted"))).toBe("warning");
    expect(tone(run("revert_failed"))).toBe("danger");
  });

  it("shows seconds, then minutes", () => {
    expect(seconds(22.4)).toBe("22 s");
    expect(seconds(300)).toBe("5.0 min");
    expect(seconds(null)).toBe("—");
  });
});
