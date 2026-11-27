#!/usr/bin/env bash
# Turn the Raspberry Pi desk unit (sunny-companion) into a full-screen Parhelion display.
# Adapted from Sunny V2's deploy/pi-kiosk.sh.
#
# Run on the Pi as the user that should own the display (needs sudo):
#   bash pi-kiosk.sh https://<core-host>.wahoo-sidewinder.ts.net/kiosk
#
# Uses cage (a single-app Wayland compositor) and Chromium on tty1, so it works on Raspberry Pi OS
# Lite and Desktop. The Pi must be on the tailnet. Sign in once with a USB keyboard using a token
# from `core pair --name pi --preset kiosk`; the cookie keeps it signed in.
# Undo: sudo systemctl disable --now parhelion-kiosk && sudo rm /etc/systemd/system/parhelion-kiosk.service
set -euo pipefail

URL="${1:-}"
case "$URL" in
  https://*/kiosk*) ;;
  *)
    echo "usage: bash pi-kiosk.sh https://<core-host>/kiosk" >&2
    exit 2
    ;;
esac
case "$URL" in
  *[[:space:]\"\'\\\$\`%]*)
    echo "the address contains characters a service file cannot hold" >&2
    exit 2
    ;;
esac
USER_NAME="$(id -un)"
USER_ID="$(id -u)"

echo "== packages"
sudo apt-get update -qq
CHROMIUM=chromium
apt-cache show chromium >/dev/null 2>&1 || CHROMIUM=chromium-browser
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq cage "$CHROMIUM" >/dev/null

echo "== stop earlier Sunny displays (their code is left in place)"
sudo systemctl disable --now sunny-kiosk.service 2>/dev/null || true
systemctl --user disable --now sunny-face.service 2>/dev/null || true

# A Pi 3B has about 905 MB usable. These keep Chromium inside it.
MEM_MB=$(awk '/MemTotal/ {print int($2 / 1024)}' /proc/meminfo)
FLAGS="--kiosk --noerrdialogs --disable-infobars --no-first-run --check-for-update-interval=31536000"
FLAGS="$FLAGS --overscroll-history-navigation=0 --ozone-platform=wayland"
FLAGS="$FLAGS --disable-extensions --disable-sync --disable-background-networking"
FLAGS="$FLAGS --disable-features=Translate,MediaRouter --disk-cache-size=33554432"
if [ "$MEM_MB" -lt 1500 ]; then
  echo "== low memory board (${MEM_MB} MB): one renderer, small JavaScript heap"
  FLAGS="$FLAGS --renderer-process-limit=1 --process-per-site --js-flags=--max-old-space-size=128"
  FLAGS="$FLAGS --enable-low-end-device-mode"
fi

echo "== kiosk service on tty1"
sudo systemctl disable --now getty@tty1.service 2>/dev/null || true
sudo tee /etc/systemd/system/parhelion-kiosk.service >/dev/null <<EOF
[Unit]
Description=Parhelion kiosk (cage + Chromium)
After=systemd-user-sessions.service network-online.target tailscaled.service
Wants=network-online.target
Conflicts=getty@tty1.service

[Service]
User=$USER_NAME
PAMName=login
TTYPath=/dev/tty1
StandardInput=tty
StandardOutput=journal
Environment=XDG_RUNTIME_DIR=/run/user/$USER_ID
ExecStartPre=/bin/sh -c 'until tailscale status >/dev/null 2>&1; do sleep 2; done'
ExecStart=/usr/bin/cage -d -s -- /usr/bin/$CHROMIUM $FLAGS --app=$URL
Restart=always
RestartSec=5
MemoryMax=700M

[Install]
WantedBy=graphical.target multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now parhelion-kiosk.service
echo "== done: Parhelion should appear on the display. Plug in a keyboard once to sign in."
