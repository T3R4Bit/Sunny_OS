#!/bin/sh
# Updates Sunny OS on a Docker Compose host when main has changed, and does nothing otherwise, so a
# cron job can run it as often as you like. Run it from this checkout. Nothing to sign in to: the
# repository is public.
#
# On TrueNAS use deploy/sunny_update.py instead: it also times the update and goes back to the
# previous version when the new one does not come up (README, "Updates").
set -eu

# Everything runs from this function, so the shell has read the whole file before git pull can
# replace it.
main() {
  if command -v midclt >/dev/null 2>&1; then
    echo "This is TrueNAS: use deploy/sunny_update.py (README, \"Updates\")." >&2
    exit 1
  fi
  repo="$(cd "$(dirname "$0")/.." && pwd)"
  # The last commit that started cleanly, kept in .git so it is never committed. A build that
  # fails leaves it behind, so the next run tries again.
  deployed="$(git -C "$repo" rev-parse --absolute-git-dir)/sunny-os-deployed"
  git -C "$repo" pull --ff-only --quiet
  head="$(git -C "$repo" rev-parse HEAD)"
  if [ -f "$deployed" ] && [ "$(cat "$deployed")" = "$head" ]; then
    echo "Sunny OS is up to date."
    return
  fi
  docker compose -f "$repo/deploy/docker-compose.yml" up --build -d
  echo "$head" > "$deployed"
  echo "Sunny OS rebuilt from $(git -C "$repo" rev-parse --short HEAD)."
}

main "$@"
exit
