#!/usr/bin/env bash
# Lets the Pi screen be updated from Sunny OS. Run on the Pi, beside pi-update.py:
#   bash pi-updater.sh https://<core-host>.wahoo-sidewinder.ts.net
# It asks for an updater key (`core pair --name pi-updater --preset updater`) without showing it.
# Run it again after changing pi-update.py: the updater never replaces itself.
# Undo: sudo systemctl disable --now sunny-os-update.timer && sudo rm -r /etc/sunny-os
set -euo pipefail

URL="${1:-}"
case "$URL" in
  *[[:space:]\"\'\\\$\`%]*) URL="" ;;
esac
case "$URL" in
  https://?*) ;;
  *)
    echo "usage: bash pi-updater.sh https://<core-host>" >&2
    exit 2
    ;;
esac
HERE="$(cd "$(dirname "$0")" && pwd)"
[ -f "$HERE/pi-update.py" ] || { echo "pi-update.py is not beside this script" >&2; exit 2; }
read -r -s -p "Updater key: " KEY
echo
case "$KEY" in
  sos_*) ;;
  *) echo "that is not a Sunny OS key" >&2; exit 2 ;;
esac

sudo install -d -m 700 /etc/sunny-os
printf 'SUNNY_OS_URL=%s\nSUNNY_OS_UPDATE_KEY=%s\n' "${URL%/}" "$KEY" |
  sudo sh -c 'umask 077 && cat > /etc/sunny-os/updater.env'
sudo install -D -m 755 -o root -g root "$HERE/pi-update.py" /usr/local/lib/sunny-os/pi-update.py

sudo tee /etc/systemd/system/sunny-os-update.service >/dev/null <<'EOF'
[Unit]
Description=Sunny OS updater (does what was asked for, if anything)
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/bin/python3 /usr/local/lib/sunny-os/pi-update.py
TimeoutStartSec=2h
EOF
sudo tee /etc/systemd/system/sunny-os-update.timer >/dev/null <<'EOF'
[Unit]
Description=Ask Sunny OS about updates

[Timer]
OnBootSec=1min
OnUnitInactiveSec=30s
AccuracySec=5s

[Install]
WantedBy=timers.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now sunny-os-update.timer
echo "== done: use Check for update in Sunny OS"
