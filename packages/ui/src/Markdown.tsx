import { memo } from "react";
import ReactMarkdown from "react-markdown";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";

/** Agent output is untrusted: no raw HTML, no images (remote origins), no automatic navigation. */
export const schema = {
  ...defaultSchema,
  tagNames: (defaultSchema.tagNames ?? []).filter(
    // "img" stays so the component below can replace it with its alt text.
    (tag) => !["picture", "source", "input"].includes(tag),
  ),
  protocols: { ...defaultSchema.protocols, href: ["http", "https", "mailto"] },
};

export const Markdown = memo(function Markdown({
  text,
  onLink,
}: {
  text: string;
  /** Asked to open an external link; the app confirms first. */
  onLink: (url: string) => void;
}) {
  return (
    <div className="markdown">
      <ReactMarkdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeSanitize, schema]]}
        components={{
          a: ({ href, children }) => (
            <button
              type="button"
              className="link"
              title={href}
              onClick={() => href && onLink(href)}
            >
              {children}
            </button>
          ),
          img: ({ alt }) => <span className="faint">[image: {alt}]</span>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
