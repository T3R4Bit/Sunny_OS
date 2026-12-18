/** Files of the vault in this window, and links to pages for elsewhere. */
import { unwrap } from "@sunny-os/api";
import { api, notify, report } from "../lib/core";
import { desktopCredentials, isDesktop } from "../lib/platform";
import { pageHref } from "./model";
import { named } from "./paste";
import type { Files } from "./rich";

export const MAX_FILE = 20_000_000;

/** A file as text, which the desktop app can also pass on. */
async function encoded(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let out = "";
  for (let i = 0; i < bytes.length; i += 32_768) {
    out += String.fromCharCode(...bytes.subarray(i, i + 32_768));
  }
  return btoa(out);
}

/** Keeps a file in the vault and returns its path there. */
export async function keepFile(file: File): Promise<string> {
  if (file.size > MAX_FILE)
    throw new Error(`${file.name} is over 20 MB, the most a page can hold.`);
  const body = { name: named(file), data: await encoded(file) };
  return (await unwrap(api.POST("/api/pages/file", { body }))).path;
}

type Found = Awaited<ReturnType<Files["open"]>>;
const KEEP = 60;
/** Files shown lately, so the same picture is not fetched for every keystroke. */
const opened = new Map<string, Promise<Found>>();

async function fetchFile(target: string, source: string): Promise<Found> {
  const { name, type, data } = await unwrap(
    api.GET("/api/pages/file", { params: { query: { target, source } } }),
  );
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  // Only pictures keep their type: anything else is there to download, never to open here.
  const shown = type.startsWith("image/") ? type : "application/octet-stream";
  return { url: URL.createObjectURL(new Blob([bytes], { type: shown })), name, type };
}

export function vaultFiles(source: string): Files {
  return {
    open(target) {
      const key = `${source}\n${target}`;
      let found = opened.get(key);
      if (!found) {
        found = fetchFile(target, source);
        opened.set(key, found);
        found.catch(() => opened.delete(key));
        const oldest = opened.size > KEEP ? opened.keys().next().value : undefined;
        if (oldest !== undefined) {
          void opened
            .get(oldest)
            ?.then(({ url }) => URL.revokeObjectURL(url))
            .catch(() => undefined);
          opened.delete(oldest);
        }
      }
      return found;
    },
  };
}

/** Copies a page's address, or the address of one heading on it. */
export async function copyPageLink(path: string, heading = ""): Promise<void> {
  try {
    const base = isDesktop ? (await desktopCredentials()).url : location.origin;
    const hash = heading ? `#${encodeURIComponent(heading)}` : "";
    await navigator.clipboard.writeText(new URL(pageHref(path) + hash, base).href);
    notify("Link copied.");
  } catch (error) {
    report(error);
  }
}
