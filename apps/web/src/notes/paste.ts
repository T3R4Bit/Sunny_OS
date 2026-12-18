/** Pasting and dropping: web pages become markdown, addresses become links, pictures are kept. */
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

const ADDRESS = /^https?:\/\/\S+$/;

/** Markup that only says where the text came from, such as what an editor puts around one line. */
function worthReading(html: string): boolean {
  return /<(h[1-6]|ul|ol|table|blockquote|pre|a\s|strong|b>|em>|i>|img)/i.test(html);
}

async function toMarkdown(html: string): Promise<string> {
  const [{ default: Turndown }, { gfm }] = await Promise.all([
    import("turndown"),
    import("turndown-plugin-gfm"),
  ]);
  const reader = new Turndown({
    headingStyle: "atx",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    emDelimiter: "*",
    hr: "---",
  });
  reader.use(gfm);
  // Pictures on other sites are not loaded here, so their address is kept as a link.
  reader.addRule("pictures", {
    filter: "img",
    replacement: (_, node) => {
      const image = node as HTMLImageElement;
      const src = image.getAttribute("src") ?? "";
      return ADDRESS.test(src) ? `[${image.alt || "picture"}](${src})` : "";
    },
  });
  reader.remove(["script", "style", "noscript", "title", "meta"] as never);
  return reader
    .turndown(html)
    .replace(/^(\s*)-\s{2,}/gm, "$1- ")
    .replace(/^(\s*\d+\.)\s{2,}/gm, "$1 ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Puts text where the selection is now, which may have moved while it was being read. */
function put(view: EditorView, text: string) {
  view.dispatch(view.state.replaceSelection(text), {
    userEvent: "input.paste",
    scrollIntoView: true,
  });
}

/** Keeps files in the vault and shows them on lines of their own. */
export async function insertFiles(
  view: EditorView,
  files: File[],
  upload: (file: File) => Promise<string>,
  at = view.state.selection.main.head,
) {
  for (const file of files) {
    const path = await upload(file);
    const pos = Math.min(at, view.state.doc.length);
    const line = view.state.doc.lineAt(pos);
    const own = line.text.trim() === "";
    const insert = `${own ? "" : "\n"}![[${path}]]\n`;
    const from = own ? line.from : line.to;
    view.dispatch({
      changes: { from, insert },
      selection: { anchor: from + insert.length },
      userEvent: "input.paste",
    });
    at = from + insert.length;
  }
}

/** A name for a picture that came without a useful one, as screenshots do. */
export function named(file: File, now = new Date()): string {
  if (file.name && !/^image\.\w+$/.test(file.name)) return file.name;
  const two = (n: number) => String(n).padStart(2, "0");
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  const kind = file.type.split("/")[1]?.replace("jpeg", "jpg").replace(/\W.*/, "") || "png";
  return `Picture ${day} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}.${kind}`;
}

export function pasting(
  upload: (file: File) => Promise<string>,
  report: (error: unknown) => void,
): Extension {
  return EditorView.domEventHandlers({
    paste(event, view) {
      const data = event.clipboardData;
      if (!data || view.state.readOnly) return false;
      const files = [...data.files];
      const text = data.getData("text/plain").trim();
      const html = data.getData("text/html");
      if (files.length && !text) {
        event.preventDefault();
        insertFiles(view, files, upload).catch(report);
        return true;
      }
      const { main } = view.state.selection;
      if (ADDRESS.test(text) && !main.empty) {
        const words = view.state.sliceDoc(main.from, main.to);
        if (!words.includes("\n") && !ADDRESS.test(words)) {
          event.preventDefault();
          put(view, `[${words}](${text})`);
          return true;
        }
      }
      if (html && worthReading(html) && !ADDRESS.test(text)) {
        event.preventDefault();
        toMarkdown(html)
          .then((found) => put(view, found || text))
          .catch(() => put(view, text));
        return true;
      }
      return false;
    },
    drop(event, view) {
      const files = [...(event.dataTransfer?.files ?? [])];
      if (!files.length || view.state.readOnly) return false;
      event.preventDefault();
      const at = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? undefined;
      insertFiles(view, files, upload, at).catch(report);
      return true;
    },
  });
}
