/**
 * Every design value in Sunny OS. Edit here, then run `pnpm gen` to rebuild the CSS variables.
 * Paper Sunrise on warm near-black, from `brand/`: no blue in the neutrals, paper text, hard edges,
 * one orange line. Orange is Sunny and what you pick, gold waits for you, red is a problem.
 */

export const color = {
  /** Neutral scale, warm near-black. Page base, and the lift toward the top of the page. */
  base: "#0c0b0a",
  baseLift: "#131211",
  /** Opaque stand-in for a panel where blur is off (Pi, lite builds). */
  solid: "#161513",
  /** Raised surface: sidebar, menus, toasts. */
  solidRaised: "#1c1b19",
  /** Dialogs and other floating layers. */
  overlay: "#23211f",

  /** Paper text ramp: primary, secondary, tertiary. */
  text: "#f4ede1",
  textDim: "#c4bfb7",
  textFaint: "#9a958d",

  /** Translucent paper fills and borders, over the base. */
  panel: "rgba(244, 237, 225, 0.04)",
  panelRaised: "rgba(244, 237, 225, 0.08)",
  hover: "rgba(244, 237, 225, 0.06)",
  hairline: "rgba(244, 237, 225, 0.1)",
  hairlineStrong: "rgba(244, 237, 225, 0.22)",
  /** The edge of a field: 3:1 against its ground, so the control is visible on its own. */
  control: "rgba(244, 237, 225, 0.38)",
  scrim: "rgba(0, 0, 0, 0.72)",

  /** Accents, semantic use only. Brand: Sunny, live state, primary action, selection, focus. */
  brand: "#ee6a2c",
  /** Waiting for you: approvals, stale data, things not checked yet. */
  warning: "#f6a21e",
  /** Problems: failures, offline, destructive actions, finance. */
  danger: "#ff8a80",

  /** Text-safe tints of the accents (WCAG AA on every ground; see tokens.test.ts). */
  brandText: "#ffa675",
  warningText: "#ffc15c",
  dangerText: "#ff968d",
  /** Text on a filled accent. */
  onAccent: "#0c0b0a",
  /** Fill behind the selected page, row or toggle. */
  highlight: "rgba(238, 106, 44, 0.16)",
  /** Quiet companion for "previous period" bars and the can't-sleep ring. */
  dangerMuted: "#8c515c",
} as const;

export const font = {
  ui: "'Geist Variable', sans-serif",
  mono: "'Geist Mono Variable', monospace",
  /** Overline, caption, body, card title, section, page title, display, hero. */
  size: {
    xs: "11px",
    sm: "12px",
    md: "14px",
    lg: "16px",
    xl: "22px",
    display: "28px",
    hero: "52px",
    /** Conversation text in the Sunny workspace: 1.6 line height for long reading. */
    prose: "15px",
  },
  /** Line heights on the 4 px grid, paired with the sizes above. */
  line: {
    xs: "16px",
    sm: "16px",
    md: "20px",
    lg: "24px",
    xl: "28px",
    display: "32px",
    hero: "56px",
    prose: "24px",
  },
  weight: { regular: "400", medium: "500", strong: "600" },
} as const;

/** Tags 2, controls and inner boxes 4, panels and dialogs 6. Never round. */
export const radius = { sm: "2px", md: "4px", lg: "6px" } as const;

export const space = {
  1: "4px",
  2: "8px",
  3: "12px",
  4: "16px",
  5: "24px",
  6: "32px",
  7: "48px",
  8: "64px",
} as const;

/** Heights of buttons, fields and rows: compact, default, touch. */
export const control = { sm: "28px", md: "32px", lg: "44px" } as const;

export const glass = {
  /** Backdrop blur for top-level layers only. At most four such layers on screen. */
  blur: "20px",
} as const;

/** Panels sit flat. Only layers that float over the page cast a shadow. */
export const elevation = { float: "0 8px 24px rgba(0, 0, 0, 0.5)" } as const;

export const motion = {
  /** Hover, press and small state changes. */
  fast: "120ms",
  base: "160ms",
  slow: "200ms",
  /** Panels that enter or expand: the drawer, the preview pane, the command menu. */
  panel: "320ms",
  /** Each chunk of a streamed reply. */
  stream: "100ms",
  /** Delay between children as a list or panel opens. */
  stagger: "36ms",
  /** One sweep of a loading placeholder. */
  shimmer: "1600ms",
  ease: "cubic-bezier(0.2, 0, 0, 1)",
  /** Weighted deceleration for things arriving. */
  easeOut: "cubic-bezier(0.16, 1, 0.3, 1)",
} as const;

export const layout = {
  sidebar: "208px",
  /** Height of every page header, the dashboard's included. */
  header: "48px",
  gridGap: "12px",
  /** Readable width for single-column pages. */
  narrow: "880px",
  /** The workspace's conversation column and its context drawer. */
  column: "720px",
  drawer: "320px",
} as const;

export const tokens = {
  color,
  font,
  radius,
  space,
  control,
  glass,
  elevation,
  motion,
  layout,
} as const;
