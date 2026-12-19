import { describe, expect, it } from "vitest";
import { siteOf } from "./sites";

describe("sites that can be shown in a page", () => {
  it.each([
    [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s",
      "youtube-nocookie.com/embed/dQw4w9WgXcQ?start=42",
    ],
    ["https://youtu.be/dQw4w9WgXcQ", "youtube-nocookie.com/embed/dQw4w9WgXcQ"],
    ["https://youtube.com/shorts/abc_-123", "youtube-nocookie.com/embed/abc_-123"],
    ["https://www.youtube.com/playlist?list=PL123", "embed/videoseries?list=PL123"],
    ["https://vimeo.com/76979871", "player.vimeo.com/video/76979871"],
    [
      "https://open.spotify.com/intl-de/track/4uLU6hMCjMI75M1A2tKUQC?si=x",
      "spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC",
    ],
    [
      "https://www.figma.com/design/abc/Name",
      "figma.com/embed?embed_host=sunny-os&url=https%3A%2F%2Fwww.figma.com",
    ],
    ["https://www.loom.com/share/0123abc", "loom.com/embed/0123abc"],
    ["https://www.google.com/maps/embed?pb=1", "google.com/maps/embed?pb=1"],
  ])("%s", (address, src) => {
    const site = siteOf(address);
    expect(site?.src).toContain(src);
    expect(new URL(site!.src).protocol).toBe("https:");
  });

  it.each([
    "https://example.com/watch?v=abc",
    "https://youtube.com.evil.example/watch?v=abc",
    "https://www.youtube.com/watch?v=a%22onload",
    "https://www.google.com/search?q=maps",
    "https://open.spotify.com/user/someone",
    "javascript:alert(1)",
    "not an address",
  ])("not %s", (address) => expect(siteOf(address)).toBeNull());
});
