# iPhone automations

Four personal automations tell Sunny OS about Sleep Focus and the wake-up alarm.

## Before you start

- **Tailscale must be connected on the iPhone** whenever these run. Core accepts tailnet addresses
  only. In the Tailscale app turn on **VPN On Demand** (or "Always on") so it is connected
  overnight. If it is off, the signal is lost and nothing retries.
- Create a key that can send signals and nothing else: Settings → Sign-ins and keys → type
  **iPhone shortcuts (signals only)**, or `core pair --name iphone --preset phone`. Copy it to the
  phone; it is shown once.
- Note your address: `https://<core-host>.wahoo-sidewinder.ts.net/api/signals`

## One shortcut to reuse

1. Shortcuts → **+** → name it `Sunny OS signal`.
2. In the shortcut's details, turn on receiving input, type **Text**.
3. Add **Split Text**: split *Shortcut Input* by custom separator `:`.
4. Add **Get Item from List**: first item. Add **Set Variable** `kind`.
5. Add **Get Item from List**: last item of the split text. Add **Set Variable** `value`.
6. Add **Get Contents of URL**:
   - URL: your `/api/signals` address
   - Method: **POST**
   - Headers: `Authorization` = `Bearer <your key>`
   - Request Body: **JSON** with two text fields, `kind` = variable `kind`,
     `value` = variable `value`
7. Run it once with the input `sleep_focus:off`. Allow it to connect when asked. A reply containing
   `"ok": true` means it works.

## The four automations

For each: Shortcuts → **Automation** → **+**, choose the trigger, choose **Run Immediately**, turn
off **Notify When Run**, then **New Blank Automation** and add the actions **Text** (the value in
the table) followed by **Run Shortcut** → `Sunny OS signal` with that text as input.

| Automation | Trigger | Text |
| --- | --- | --- |
| Sleep Focus on | **Sleep** focus → **When Turning On** | `sleep_focus:on` |
| Sleep Focus off | **Sleep** focus → **When Turning Off** | `sleep_focus:off` |
| Alarm stopped | **Alarm** → **Is Stopped** → *Wake-Up* alarm | `alarm:stopped` |
| Alarm snoozed | **Alarm** → **Is Snoozed** → *Wake-Up* alarm | `alarm:snoozed` |

If the Sleep focus is not listed, add it in Settings → Focus first.

Optional: a fifth automation each evening can send `alarm_set:07:00` so the morning debrief is
prepared ten minutes before. With the splitter above that text would break at both colons, so give
it its own **Get Contents of URL** action with `kind` = `alarm_set`, `value` = `07:00`. The same
time can be set in Sunny OS under Settings → Sleep.

A phone key may send `sleep_focus`, `alarm` and `alarm_set`, and nothing else. Settings → Sign-ins
and keys shows the tailnet address it was last used from; if that is not your phone, revoke it and
make a new one.

## What Sunny OS does with them

| Signal | Effect |
| --- | --- |
| Sleep Focus on | Strong evidence for sleep. Night mode still waits for the 10-minute confirm window. |
| Alarm stopped (04:00 to 18:00) | Wakes immediately. |
| Sleep Focus off (04:00 to 18:00) | Wakes, unless the alarm was snoozed in the last 12 minutes. |
| Alarm snoozed | Stays asleep. |

## Check

Settings → Sleep shows every transition with the signals behind it. If nothing appears: confirm
Tailscale is connected, then run the automation by hand and read the reply. `401` is a wrong key,
`403` a key without the signals scope or a non-tailnet address, `429` more than 30 signals in a
minute.
