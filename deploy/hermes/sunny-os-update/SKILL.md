---
name: sunny-os-update
description: "Update Sunny OS on the NAS, and read how the last update went: versions, how long it took, and whether it went back."
---

# Updating Sunny OS

Sunny OS core runs in the TrueNAS app `sunny-os`, in the same app as you. An update restarts the
whole app, you included. The update runs on the NAS by itself, so it finishes even while you are
restarting.

## Start an update

Only when the owner asks, or a schedule they set says to. Use the NAS login from your
`truenas-management` skill (user `sunny`, `sudo midclt`):

1. Find the job: `sudo midclt call cronjob.query '[["description","=","Sunny OS update"]]'`, and
   note its `id`.
2. Start it: `sudo midclt call cronjob.run <id>`. This returns at once.
3. Tell the owner it has started and that you will be back in about a minute. Then end your
   reply: the restart cuts off anything still running.

## Read the result

`/opt/data/sunny-os-update.json` holds the last run. Sunny OS also shows it in Settings > About
and sends the owner a notice when an update finishes.

- `status`:
  - `running`: still going.
  - `current`: there was nothing newer.
  - `updated`: the new version is healthy.
  - `reverted`: the new version was not healthy in time, and the previous version is running
    again.
  - `skipped`: this version failed before, so it was not tried again.
  - `revert_failed`: going back failed too.
  - `error`: the update stopped before restarting anything; `error` says why.
- `from.version` and `to.version`.
- Seconds: `pull_s`, `restart_s`, `boot_s` (until it answered), `revert_s` and `total_s`.
- On a failure: `error`, and `log_tail`, the last lines the failed version printed.

After `reverted`, tell the owner the version, the error and the useful lines of `log_tail`, so the
fault can be fixed in the Sunny OS repository. Do not start the same version again; the updater
skips it until a newer one is published. After `revert_failed`, tell the owner at once: Sunny OS
may be down.

## Do not

- Edit the app's compose file, the update script, or its folder on the NAS.
- Start an update while one is `running`.
- Retry a failed update in a loop.
