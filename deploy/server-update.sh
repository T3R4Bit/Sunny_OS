#!/bin/sh
# Updates Sunny OS core when there is something newer, and does nothing otherwise, so a cron job
# can run it as often as you like. Nothing to sign in to: the repository and image are public.
#
# TrueNAS (as root): pulls the image GitHub built and restarts the app on it.
#   sh server-update.sh            # the app named "sunny-os"
#   sh server-update.sh my-app     # an app with another name
# The same check fits in one line, so a TrueNAS cron job needs no copy of this file:
#   docker pull ghcr.io/t3r4bit/sunny-os-core:latest | grep -q 'Downloaded newer image' && midclt call -job app.redeploy sunny-os
#
# Docker Compose host (run from this checkout): pulls main and rebuilds when it changed.
#
# Desktop apps offer the new version the next time they start.
set -eu

IMAGE="ghcr.io/t3r4bit/sunny-os-core:latest"

# Everything runs from this function, so the shell has read the whole file before git pull can
# replace it.
main() {
  if command -v midclt >/dev/null 2>&1; then
    out="$(docker pull "$IMAGE")"
    case "$out" in
      *"Downloaded newer image"*)
        # The supported way to restart a TrueNAS app. Hermes, in the same app, restarts too.
        midclt call -job app.redeploy "${1:-sunny-os}" >/dev/null
        echo "Sunny OS updated to the newest image." ;;
      *) echo "Sunny OS is up to date." ;;
    esac
  else
    repo="$(cd "$(dirname "$0")/.." && pwd)"
    before="$(git -C "$repo" rev-parse HEAD)"
    git -C "$repo" pull --ff-only --quiet
    if [ "$(git -C "$repo" rev-parse HEAD)" = "$before" ]; then
      echo "Sunny OS is up to date."
      return
    fi
    docker compose -f "$repo/deploy/docker-compose.yml" up --build -d
    echo "Sunny OS rebuilt from $(git -C "$repo" rev-parse --short HEAD)."
  fi
}

main "$@"
exit
