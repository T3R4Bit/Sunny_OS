/**
 * Every design value in Sunny OS. Edit here, then run `pnpm gen` to rebuild the CSS variables.
 * Paper Sunrise on navy, from `brand/`: deep navy grounds, paper text, hard edges, one orange line.
 */

export const color = {
  /** Page base, and the lift toward the top of the page. */
  base: "#0a0f1c",
  baseLift: "#10182b",
  /** Opaque stand-in for glass where blur is off (Pi, lite builds). */
  solid: "#111a2e",
  /** Raised navy: sidebar, menus and notices. */
  solidRaised: "#17223b",

  /** Paper text ramp. */
  text: "#f4ede1",
  textDim: "#d3cec6",
  textFaint: "#abb0bd",

  /** Translucent paper fills and hairlines, over the base. */
  panel: "rgba(244, 237, 225, 0.04)",
  panelRaised: "rgba(244, 237, 225, 0.08)",
  hairline: "rgba(244, 237, 225, 0.11)",
  hairlineStrong: "rgba(244, 237, 225, 0.24)",
  scrim: "rgba(3, 5, 12, 0.74)",

  /** Accents, semantic use only: orange is Sunny and what you pick, gold waits for you, red alerts. */
  action: "#f6a21e",
  sunny: "#ee6a2c",
  alert: "#ff8a80",

  /** Text-safe tints of the accents (WCAG AA on base and panels; see tokens.test.ts). */
  actionText: "#ffc15c",
  sunnyText: "#ffa675",
  alertText: "#ff968d",
  /** Fill behind the selected page, row or toggle. */
  highlight: "rgba(238, 106, 44, 0.18)",
  /** Quiet companion for "previous period" bars. */
  alertMuted: "#8c515c",
} as const;

export const font = {
  ui: "'Geist Variable', sans-serif",
  mono: "'Geist Mono Variable', monospace",
  size: { xs: "11px", sm: "12.5px", md: "14px", lg: "18px", xl: "28px", hero: "52px" },
} as const;

export const radius = { sm: "2px", md: "4px", lg: "6px" } as const;

export const space = {
  1: "4px",
  2: "8px",
  3: "12px",
  4: "16px",
  5: "24px",
  6: "32px",
} as const;

export const glass = {
  /** Backdrop blur for top-level panels only. At most four such layers on screen. */
  blur: "20px",
} as const;

export const motion = {
  fast: "120ms",
  base: "160ms",
  slow: "200ms",
  ease: "cubic-bezier(0.2, 0, 0, 1)",
} as const;

export const layout = { sidebar: "200px", sidebarNarrow: "56px", gridGap: "10px" } as const;

export const tokens = { color, font, radius, space, glass, motion, layout } as const;
