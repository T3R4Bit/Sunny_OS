# Sunny brand kit

Sunny is the assistant. Sunny OS is the app. This kit covers both.

**Line:** Out of your light.

## The icon: the Slip

![Sunny icon](png/icon-256.png)

A sun cut at the horizon, with the two halves slid apart.

| Part | Means | Comes from |
| --- | --- | --- |
| Top half, yellow | Your day: the things you act on | `#f7d101` is already "action" |
| Bottom half, blue | Sunny: what runs under the horizon, including night jobs | `#2596be` is already "Sunny" |
| The horizon | The line between awake and asleep | The 5 a.m. day boundary and the sleep states |
| The slip | The two shapes read as an S. Watching a thing shifts it | The Observer Effect reference and the Observer view |

It replaces the dot and two arcs in `apps/web/public/mark.svg`. That mark reads like a loading
spinner, and its single centre dot sits close to the unblinking eye of HAL 9000. This kit does not
change the app. Swapping the icons is a separate step.

### Construction

On a 1024 grid with a unit of 32: radius 9u, each half moved 2u sideways (top right, bottom left),
horizon 1u. At 16 and 32 px use `mark-small.svg`, which is redrawn so the horizon stays on whole
pixels.

### Use

- Clear space: half the radius on every side. The tiled icons already include it.
- Smallest size: 16 px, small drawing only.
- Colour on graphite is the default. On light grounds use one ink (`mark-mono-dark.svg`).
- Yellow stays on top. Do not mirror, rotate, outline, add a gradient or glow, close the horizon, or
  put a face on it.

### Files

| File | For |
| --- | --- |
| `svg/icon.svg`, `png/icon-*.png` | App icon, rounded tile |
| `svg/icon-square.svg`, `png/apple-touch-icon-180.png`, `png/icon-maskable-512.png` | Platforms that cut their own corners |
| `svg/favicon.svg`, `svg/mark-small.svg` | Browser tab and tray |
| `png/sunny.ico` | Windows |
| `svg/mark.svg`, `svg/mark-mono-*.svg` | The mark without a tile |
| `svg/lockup*.svg`, `svg/wordmark*.svg` | Mark with name, name alone |
| `avatar.html` | The animated mark |

Rebuild with `node brand/build.js` from the repo root. The geometry lives in that script.

## Idea

An assistant named for the sun should light things up and then get out of the way. When Alexander
offered Diogenes anything he wanted, Diogenes asked him to stand out of his light. That request is
the brand: help that does not block you.

Five rules follow. Each is already close to something in the spec or plan.

| Rule | Source | In Sunny |
| --- | --- | --- |
| Stay out of the light | Diogenes, as told by Plutarch and Diogenes Laërtius. The accounts may be apocryphal | Nothing pushes while you sleep. The plan budgets about 3 unprompted messages a day |
| Live at the edge of attention | Weiser and Brown, "Designing Calm Technology", 1995 | The Observer view is read at a glance |
| Show what is there | Plato's sun, which makes things visible (Republic 507b to 509c) | "Not connected" is said plainly. Nothing is invented |
| Facts to Sunny, choices to you | Epictetus, *Enchiridion* 1, on what is and is not ours to control. Also the name of your handheld | Health hints state facts and never prescribe |
| Memory you can inspect | Clark and Chalmers, "The Extended Mind", 1998: an outside memory counts when it is reliable, reachable and trusted | Markdown you can read and edit, with provenance |

## Pop culture: what to take and what to leave

| Reference | Take | Leave |
| --- | --- | --- |
| HAL 9000 | Calm delivery | The eye, secrecy, deciding for the crew |
| JARVIS | Competence and dry wit, already the personality you wrote down | Film HUD graphics. The spec bans copying film interfaces |
| TARS, *Interstellar* | Humour as a setting you can turn, like your personality dials | The monolith body |
| GERTY, *Moon* | State readable at a glance | The smiley face |
| Samantha, *Her* | A voice that fits home | Simulated intimacy |
| *Sunny*, Apple TV+, 2024 | Nothing visual | A white, round robot. The name is taken there, so do not look like it |
| Bobby Hebb, "Sunny", 1966 | Hebb described it as choosing a sunny disposition after a loss | Retro soul styling |
| Otl Aicher, Munich 1972 | A sun built from plain geometry | The radiating garland |
| AI sparkle icons | Nothing | The four-point star, which now reads as a button for "AI feature" |
| Bluecoats, *The Observer Effect*, 2025 | Layering and hard edges, your reference | Their logo. It is described as a pink, yellow and blue cube, so Sunny uses no cube |

The HAL, TARS and GERTY readings are interpretation. The Bluecoats logo description comes from an
unofficial listing.

## Voice

Calm, dry, precise. Anticipates, never fusses.

- Facts first, in the shortest accurate phrasing.
- No emoji, no exclamation marks, no filler.
- Say what is unknown or not connected.
- Dry humour rarely, and never in an alert.

| Moment | Say | Not |
| --- | --- | --- |
| Morning | 3 events. First at 09:30. Rain after 15:00. | Good morning! Ready to crush it? |
| Missing source | Garmin is not connected. Sleep data is unavailable. | Oops, something went wrong. |
| Approval | Send this reply? It goes to 1 recipient. | I'd love to send this for you. |
| Error | Calendar sync failed at 06:12. Last good copy: 05:00. | Uh oh. |
| Late night | 02:14. The night jobs are waiting for you to stop. | You should really get some sleep. |

## Colour

Source of truth: `packages/ui/tokens.ts`. The names below are for talking about them.

| Name | Hex | Job | Text tint | Contrast on graphite / white |
| --- | --- | --- | --- | --- |
| Graphite | `#07080a` | Ground | | |
| Silver | `#e8ebf0` | Text | | 16.8 / 1.2 |
| Noon | `#f7d101` | Action, focus | `#fbe05a` | 13.4 / 1.5 |
| Sunny | `#2596be` | Sunny, live state, data | `#63c3e6` | 5.9 / 3.4 |
| Flare | `#c80f67` | Alerts, volatility, finance | `#ff6fb0` | 3.6 / 5.7 |

Flare is absent from the resting icon on purpose: it appears when something is wrong. Use the text
tint for small Flare text on graphite. Never put Noon text on white.

## Type

- **Geist** for the interface, **Geist Mono** for data, times and logs. Self-hosted.
- The wordmark is drawn, lowercase, from the same arcs and flat cuts as the mark. Do not set it in a
  font.

## Shape and motion

- Hard edges, interface radius 6 px or less. Only app icon tiles are rounder.
- Half circles and straight cuts. One iridescent seam per panel.
- Interface motion 120 to 200 ms, transform and opacity only. The avatar's working, waiting and
  breathing loops are slower by design.
- `prefers-reduced-motion` shows the still pose.

## Avatar states

`avatar.html` animates the mark with no drawn frames. Open `avatar.html#sleeping` to load one state.

| State | Pose |
| --- | --- |
| awake | At rest |
| listening | The horizon opens |
| working | The halves cross and part |
| speaking | The horizon follows `--level`, the speech amplitude (random in the demo) |
| approval | Yellow seam, pulsing |
| error | Magenta seam |
| sleeping | Night half only, breathing |
| cant-sleep | Both halves dimmed |
| offline | Grey, still |

Not measured on the Raspberry Pi.

## Not checked

No trademark or reverse image search was done on the mark, and split-circle logos exist. Search
before using it commercially. The name "Sunny" is shared with other products and a TV series.

## Sources

- Diogenes and Alexander: <https://en.wikipedia.org/wiki/Diogenes_and_Alexander>
- Analogy of the sun: <https://en.wikipedia.org/wiki/Analogy_of_the_Sun>
- Enchiridion: <https://en.wikisource.org/wiki/Encheiridion_of_Epictetus_(George_Long)>
- The Extended Mind: <https://web.ics.purdue.edu/~drkelly/ClarkChalmersTheExtendedMind1998.pdf>
- Calm technology: <https://en.wikipedia.org/wiki/Calm_technology>
- *Sunny* (TV): <https://japantimes.co.jp/culture/2024/07/05/tv-streaming/sunny-rashida-jones-apple-tv-kyoto>
- "Sunny" (song): <https://en.wikipedia.org/wiki/Sunny_(Bobby_Hebb_song)>
- Munich 1972 emblem: <https://www.logohistories.com/p/munich-1972-logo-otl-aicher-department-xi>
- Sparkle icons: <https://slate.com/technology/2025/12/artificial-intelligence-tools-icon-google-gemini-chatgpt-design.html>
- Bluecoats 2025: <https://bluecoats.com/equipment/store/the-observer-effect>
