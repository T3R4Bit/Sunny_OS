# Sunny brand kit

Sunny is the assistant. Sunny OS is the app. This kit covers both.

**Line:** Out of your light.

## The icon: the Orbit

![Sunny icon](png/icon-256.png)

A slanted S with one line sweeping round it to a dot.

| Part | Means |
| --- | --- |
| The S | Sunny |
| The line | Goes round you rather than across your path |
| The dot | The sun Sunny is named for, and the part that moves when Sunny does something |
| The rising slant | Bottom left to top right, like a sunrise |

These meanings are interpretation, written after the shape was chosen.

It replaces the earlier dot and two arcs as the web favicon and the desktop app icon. The sidebar and
sign-in screen show the small mark beside the wordmark. `build.js` writes those files too.

### Construction

On a 1024 grid:

- **S:** two half rounds and flat cuts, 170 bars, slanted 16 degrees, scaled to 86%.
- **Line:** an ellipse 784 by 200, rising 14 degrees, 30 wide, rounded ends. The front half has a
  gap cut out of the S around it. It is placed so the same area of S shows above and below.
- **Dot:** radius 72, on the same ellipse. The line starts 24 short of it. There is no line between
  the dot and the top of the S.
- **32 px and under:** a heavier drawing so the line survives (`favicon.svg`): line 66, dot 92,
  wider gaps in the S, and the whole mark 7% larger.

### Light and dark

| | Tile | S and dot | Line |
| --- | --- | --- | --- |
| Light mode | Orange | Paper | Navy |
| Dark mode | Navy | Paper | Orange |

The web mark follows the setting by itself: the browser tab follows the system, and the sidebar logo
follows the app, which is dark. The desktop app icon and its tray icon do not switch, so they are
always navy.

### Use

- Clear space: the width of the dot on every side. The tiled icons already include it.
- Smallest size: 48 px for the full drawing, 16 px for the small one.
- The orange tile is the default. Use the navy tile in dark mode.
- Do not mirror, rotate, stretch, outline, add a gradient or glow, close the gaps, add a second line,
  or put a face on it.

### Files

| File | For |
| --- | --- |
| `svg/icon.svg`, `png/icon-48.png` to `icon-1024.png` | App icon, rounded orange tile |
| `svg/icon-square.svg`, `png/apple-touch-icon-180.png`, `png/icon-maskable-512.png` | Platforms that cut their own corners |
| `svg/favicon.svg`, `png/icon-16.png` to `icon-32.png` | Browser tab and tray |
| `*-dark*` in `svg/` and `png/`, `png/sunny-dark.ico` | The same icons for dark mode |
| `png/sunny.ico` | Windows |
| `svg/mark.svg` | The mark without a tile, on light grounds |
| `svg/mark-dark-ground.svg` | The same, on navy or other dark grounds |
| `svg/mark-mono-*.svg` | One ink |
| `svg/mark-small*.svg` | Small drawing without a tile |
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

## Colour: Paper Sunrise

| Name | Hex | Job | Contrast on navy / paper |
| --- | --- | --- | --- |
| Orange | `#ee6a2c` | The brand: icon tile, the S on light grounds, the line on dark ones | 3.8 / 2.7 |
| Paper | `#f4ede1` | Light ground, and the S on orange or navy | 10.3 / 1.0 |
| Navy | `#23365c` | Text on light grounds, dark ground, the line on orange | 1.0 / 10.3 |
| Gold | `#f6a21e` | Waiting for you, focus on navy | 5.8 / 1.8 |
| Red | `#c93f3a` | Alerts on paper | 2.4 / 4.2 |
| Red, light | `#ff8a80` | Alerts on navy | 5.2 / 2.0 |

- Body text is navy on paper or paper on navy. Orange and gold are never text on paper.
- Paper on orange is 2.7. That is fine for the icon and too low for text.

The app uses these through `packages/ui/tokens.ts`, on much darker shades of navy so that panels and
small text stay readable. Its alert and text tints are slightly lighter for the same reason.

## Type

- **Geist** for the interface, **Geist Mono** for data, times and logs. Self-hosted.
- The wordmark is drawn, lowercase, with the same half rounds, flat cuts and slant as the icon. Do
  not set it in a font.

## Shape and motion

- Hard edges, interface radius 6 px or less. Only app icon tiles are rounder.
- Half circles, straight cuts and the one orbit line.
- Interface motion 120 to 200 ms, transform and opacity only. The avatar's orbit, pulse and breathing
  loops are slower by design.
- `prefers-reduced-motion` shows the still pose.

## Avatar states

`avatar.html` animates the mark with no drawn frames. Open `avatar.html#sleeping` to load one state.

| State | Pose |
| --- | --- |
| awake | At rest |
| listening | The dot swells |
| working | The dot goes round, passing behind the S |
| speaking | The dot's size follows the speech amplitude (random in the demo) |
| approval | Line and dot gold, dot pulsing |
| error | Line and dot red |
| sleeping | The S alone, breathing |
| cant-sleep | Dimmed, the dot circling slowly |
| offline | Grey, still |

Not measured on the Raspberry Pi.

## Not checked

No trademark or reverse image search was done on the mark, and letters with an orbit round them are
common in logos. Search before using it commercially. The name "Sunny" is shared with other products
and a TV series.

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
