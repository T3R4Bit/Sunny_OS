import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./Markdown";

const render = (text: string) => renderToStaticMarkup(<Markdown text={text} onLink={() => {}} />);

describe("Markdown", () => {
  it("drops raw HTML, scripts and handlers", () => {
    const html = render(
      'hi <script>alert(1)</script> <img src=x onerror=alert(1)> <iframe src="https://e.test">',
    );
    expect(html).not.toMatch(/<script|<img|<iframe|onerror/i);
  });

  it("never emits a navigable link or a remote image", () => {
    const html = render("[a](https://e.test) [b](javascript:alert(1)) ![c](https://e.test/p.png)");
    expect(html).not.toMatch(/href=|<img|javascript:/i);
    expect(html).toContain("[image: c]");
  });

  it("renders ordinary markdown", () => {
    const html = render("**bold**\n\n| a |\n| - |\n| 1 |");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<table>");
  });
});
