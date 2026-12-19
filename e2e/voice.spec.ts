/** Sunny's voice, on fixtures: silence of about the right length, so timing and buttons are real. */
import type { Page } from "@playwright/test";
import { expect, open, test } from "./helpers";

/** What was sent to be said, in order. */
function heard(page: Page): string[] {
  const said: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/voice/speak")) said.push(request.postDataJSON().text);
  });
  return said;
}

const readWhen = (page: Page, when: string) =>
  page.addInitScript((value) => localStorage.setItem("sunny.voice.read", value), when);

async function say(page: Page, text: string) {
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill(text);
  await box.press("Enter");
}

const stopVoice = (page: Page) => page.getByRole("button", { name: "Stop voice" });

test("voice: a typed message gets no spoken reply, and Listen reads one", async ({ page }) => {
  const said = heard(page);
  await open(page, "/chats");
  await say(page, "What is on today?");
  const listen = page.getByRole("button", { name: "Read this reply aloud" }).last();
  await expect(listen).toBeVisible({ timeout: 15_000 });
  expect(said).toEqual([]);

  await listen.click();
  await expect(page.getByRole("button", { name: "Stop reading" })).toBeVisible();
  await expect(stopVoice(page)).toBeVisible();
  await expect.poll(() => said.length).toBeGreaterThan(0);
  await page.screenshot({ path: "docs/screenshots/voice-chat.png" });
  await page.keyboard.press("l");
  await expect(stopVoice(page)).toHaveCount(0);
  // L reads the last reply again, and it ends by itself.
  await page.keyboard.press("l");
  await expect(stopVoice(page)).toBeVisible();
  await stopVoice(page).click();
  await expect(stopVoice(page)).toHaveCount(0);
});

test("voice: always on, a reply is read as it is written and goes on elsewhere", async ({
  page,
}) => {
  await readWhen(page, "always");
  const said = heard(page);
  await open(page, "/chats");
  await expect(page.getByText("New chat").first()).toBeVisible();
  await say(page, "What is on today?");
  await expect.poll(() => said.length, { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(page.locator(".state-badge")).toHaveText("Speaking", { timeout: 15_000 });

  await page.getByRole("link", { name: /^Workspace/ }).click();
  const note = page.getByRole("region", { name: "Voice" });
  await expect(note).toContainText("Sunny is");
  await page.screenshot({ path: "docs/screenshots/voice-elsewhere.png" });
  await note.getByRole("button", { name: "Stop voice" }).click();
  await expect(note).toHaveCount(0);
});

test("voice: a dictated message gets a spoken reply", async ({ page, context }) => {
  await context.grantPermissions(["microphone"]);
  // A microphone that hums, since the test machine has none.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const tone = audio.createOscillator();
      const out = audio.createMediaStreamDestination();
      tone.connect(out);
      tone.start();
      return out.stream;
    };
  });
  const said = heard(page);
  await open(page, "/chats");
  await page.getByRole("button", { name: "Speak a message" }).click();
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "Stop listening" }).click();
  const box = page.getByRole("textbox", { name: "Message" });
  await expect(box).toHaveValue("Fixture transcript.");
  await box.press("Enter");
  await expect.poll(() => said.length, { timeout: 15_000 }).toBeGreaterThan(0);
  await stopVoice(page).click();
});

test("voice: a question Sunny asks meanwhile is said as well, once", async ({ page }) => {
  await readWhen(page, "always");
  const said = heard(page);
  await open(page, "/chats");
  await say(page, "Which folder is it? Ask me first");
  const card = page.locator("form.approval").filter({ hasText: "Sunny asks" });
  await expect(card).toContainText("Which one do you mean?");
  const asked = () => said.filter((text) => text.includes("Which one do you mean?"));
  await expect.poll(() => asked().length).toBe(1);
  expect(asked()[0]).toContain("- The notes folder");
  await card.getByRole("button", { name: "The notes folder" }).click();
  // Sunny carries on aloud with what came of it.
  await expect.poll(() => said.join(" "), { timeout: 15_000 }).toContain("Using The notes folder");
  expect(asked()).toHaveLength(1);
});

test("voice: a failed speech server says so once and lets go", async ({ page, problems }) => {
  await page.route("**/api/voice/speak", (route) =>
    route.fulfill({ status: 502, json: { detail: "Text to speech did not answer" } }),
  );
  await open(page, "/debrief");
  await page.getByRole("button", { name: "Read this debrief aloud" }).click();
  await expect(page.getByRole("alert")).toContainText("Text to speech did not answer");
  await expect(stopVoice(page)).toHaveCount(0);
  // The browser logs the failed request itself.
  problems.splice(0);
});

test("voice: the debrief is read by its headings, without its buttons", async ({ page }) => {
  const said = heard(page);
  await open(page, "/debrief?mode=morning");
  await page.getByRole("button", { name: "Read this debrief aloud" }).click();
  await expect.poll(() => said.length, { timeout: 15_000 }).toBeGreaterThan(1);
  expect(said[0]).toMatch(/^## /);
  expect(said.join("\n")).not.toMatch(/Approve|Dismiss|undefined/);
  await page.getByRole("button", { name: "Stop reading" }).click();
});

test("voice: try a mix, keep it, and choose when replies are read", async ({ page }) => {
  await open(page, "/settings#voice");
  const voice = page.getByRole("combobox", { name: "Voice", exact: true });
  await expect(voice).toHaveValue("af_heart");
  const save = page.locator("#voice").getByRole("button", { name: "Save" });
  await expect(save).toBeDisabled();
  await voice.selectOption("bf_emma");
  await page.getByRole("combobox", { name: "Mixed with" }).selectOption("af_bella");
  await page.getByRole("slider", { name: /How much/ }).fill("40");

  const trial = page.waitForRequest("**/api/voice/speak");
  await page.getByRole("button", { name: "Hear it" }).click();
  expect((await trial).postDataJSON()).toMatchObject({
    voice: "bf_emma(60)+af_bella(40)",
    speed: 1,
  });
  await page.locator("#voice").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "docs/screenshots/voice-settings.png" });
  await save.click();
  await expect(page.getByText("Sunny has a new voice")).toBeVisible();
  await expect(page.getByRole("slider", { name: /How much/ })).toHaveValue("40");

  await page.getByRole("button", { name: "Always" }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "Always" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("combobox", { name: "Mixed with" })).toHaveValue("af_bella");

  // Back to how it was, for the tests that follow.
  await page.getByRole("combobox", { name: "Mixed with" }).selectOption("");
  await voice.selectOption("af_heart");
  await save.click();
  await expect(voice).toHaveValue("af_heart");
});
