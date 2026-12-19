/**
 * Players and boards of other sites that a page can show in place. Only these may open a frame: core's
 * content security policy names the same hosts (`FRAMES` in security.py), so a new one goes in both.
 */

export interface Site {
  name: string;
  /** What the frame opens. */
  src: string;
  /** Height as a share of the width, or a fixed number of pixels above 2. */
  height: number;
}

type Make = (url: URL) => string | null;

const path = (url: URL, at: number) => url.pathname.split("/").filter(Boolean)[at] ?? "";
const id = (text: string) => (/^[\w-]{1,64}$/.test(text) ? text : null);

const youtube: Make = (url) => {
  const video =
    url.hostname === "youtu.be"
      ? path(url, 0)
      : ["shorts", "embed", "live"].includes(path(url, 0))
        ? path(url, 1)
        : (url.searchParams.get("v") ?? "");
  const list = url.searchParams.get("list") ?? "";
  if (path(url, 0) === "playlist" && id(list)) {
    return `https://www.youtube-nocookie.com/embed/videoseries?list=${list}`;
  }
  if (!id(video)) return null;
  const start = /^(\d+)s?$/.exec(url.searchParams.get("t") ?? "")?.[1];
  return `https://www.youtube-nocookie.com/embed/${video}${start ? `?start=${start}` : ""}`;
};

const SITES: { hosts: string[]; name: string; height: number; make: Make }[] = [
  {
    hosts: ["youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"],
    name: "YouTube",
    height: 9 / 16,
    make: youtube,
  },
  {
    hosts: ["vimeo.com"],
    name: "Vimeo",
    height: 9 / 16,
    make: (url) =>
      /^\d+$/.test(path(url, 0)) ? `https://player.vimeo.com/video/${path(url, 0)}` : null,
  },
  {
    hosts: ["open.spotify.com"],
    name: "Spotify",
    height: 352,
    make: (url) => {
      const parts = url.pathname.split("/").filter((p) => p && !p.startsWith("intl-"));
      const [kind = "", item = ""] = parts[0] === "embed" ? parts.slice(1) : parts;
      const known = ["track", "album", "playlist", "artist", "episode", "show"].includes(kind);
      return known && id(item) ? `https://open.spotify.com/embed/${kind}/${item}` : null;
    },
  },
  {
    hosts: ["figma.com"],
    name: "Figma",
    height: 3 / 4,
    make: (url) =>
      ["file", "design", "proto", "board"].includes(path(url, 0))
        ? `https://www.figma.com/embed?embed_host=sunny-os&url=${encodeURIComponent(url.href)}`
        : null,
  },
  {
    hosts: ["loom.com"],
    name: "Loom",
    height: 9 / 16,
    make: (url) =>
      path(url, 0) === "share" && id(path(url, 1))
        ? `https://www.loom.com/embed/${path(url, 1)}`
        : null,
  },
  {
    hosts: ["google.com"],
    name: "Google Maps",
    height: 3 / 4,
    // Only the address Google gives under "Embed a map" may be framed.
    make: (url) => (url.pathname === "/maps/embed" ? url.href : null),
  },
];

/** The frame for an address, or null when its site cannot be shown in a page. */
export function siteOf(address: string): Site | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.replace(/^www\./, "");
  const site = SITES.find((s) => s.hosts.includes(host));
  const src = site?.make(url);
  return site && src ? { name: site.name, src, height: site.height } : null;
}

export const hostOf = (address: string) => {
  try {
    return new URL(address).hostname.replace(/^www\./, "");
  } catch {
    return address;
  }
};
