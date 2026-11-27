/**
 * Every design value in Parhelion. Edit here, then run `pnpm gen` to rebuild the CSS variables.
 * Dark glass: near-black graphite, layered translucency, hard edges, one iridescent seam.
 */

export const color = {
  /** Page base, and the lift toward the vignette's centre. */
  base: "#07080a",
  baseLift: "#0e1013",
  /** Opaque stand-in for glass where blur is off (Pi, lite builds). */
  solid: "#121419",
  solidRaised: "#191c22",

  /** Silver text ramp. */
  text: "#e8ebf0",
  textDim: "#aab2bf",
  textFaint: "#848d9b",

  /** Translucent fills and hairlines, over the base. */
  panel: "rgba(255, 255, 255, 0.05)",
  panelRaised: "rgba(255, 255, 255, 0.08)",
  hairline: "rgba(255, 255, 255, 0.12)",
  hairlineStrong: "rgba(255, 255, 255, 0.22)",
  scrim: "rgba(3, 4, 6, 0.66)",

  /** Accents, semantic use only. */
  action: "#f7d101",
  sunny: "#2596be",
  alert: "#c80f67",

  /** Text-safe tints of the accents (WCAG AA on base and panels; see tokens.test.ts). */
  actionText: "#fbe05a",
  sunnyText: "#63c3e6",
  alertText: "#ff6fb0",
  /** Quiet companion for "previous period" bars. */
  alertMuted: "#6b2c4c",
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
  /** Opacity of the conic iridescent top edge. */
  edgeOpacity: "0.5",
  grainOpacity: "0.05",
} as const;

export const motion = {
  fast: "120ms",
  base: "160ms",
  slow: "200ms",
  ease: "cubic-bezier(0.2, 0, 0, 1)",
} as const;

export const layout = { sidebar: "200px", sidebarNarrow: "56px", gridGap: "10px" } as const;

export const tokens = { color, font, radius, space, glass, motion, layout } as const;
