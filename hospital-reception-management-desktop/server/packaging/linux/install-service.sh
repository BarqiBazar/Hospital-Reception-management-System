#!/usr/bin/env bash
# Installs the HMS server as a systemd background service — no Electron window, auto-starts on boot,
# auto-restarts if it crashes. Run this ONCE, with sudo, AFTER installing the .deb (or extracting the
# AppImage), on the machine that will act as the hospital's SERVER PC.
#
# Usage:
#   sudo ./install-service.sh                 # runs the service as the user who invoked sudo
#   sudo ./install-service.sh --user reception # runs the service as a specific Linux user
#
# WHY THE USER MATTERS: the server stores its database under that user's home directory
# (~/.local/share/hospital-reception-management-system/server/databases/...). If this machine was
# already used with the normal GUI app (double-clicking the icon) under a particular Linux login,
# install the service under THAT SAME login so it picks up the existing data instead of starting
# an empty database. For a brand-new install, any dedicated login works.
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this with sudo: sudo $0 [--user <username>]" >&2
  exit 1
fi

RUN_USER=""
while [ $# -gt 0 ]; do
  case "$1" in
    --user) RUN_USER="$2"; shift 2 ;;
    --user=*) RUN_USER="${1#--user=}"; shift ;;
    *) echo "Unknown argument: $1" >&2; exit 1 ;;
  esac
done

if [ -z "$RUN_USER" ]; then
  RUN_USER="${SUDO_USER:-$(logname 2>/dev/null || true)}"
fi
if [ -z "$RUN_USER" ] || [ "$RUN_USER" = "root" ]; then
  echo "⚠ Could not determine a non-root login to run the service as, and none was given with --user." >&2
  echo "  Re-run as:  sudo ./install-service.sh --user <the-login-that-normally-opens-the-app>" >&2
  exit 1
fi
if ! id "$RUN_USER" >/dev/null 2>&1; then
  echo "✗ No such Linux user: $RUN_USER" >&2
  exit 1
fi

# --- Locate the installed app (electron-builder's Linux target installs under /opt/<productName>/,
#     whose name contains spaces — a stable symlink avoids any quoting trouble in the unit file). ---
APP_DIR=""
for d in /opt/"Hospital Reception Management System" /opt/hrms-server; do
  if [ -x "$d/hospital-reception-management-system" ]; then APP_DIR="$d"; break; fi
done
if [ -z "$APP_DIR" ]; then
  echo "✗ Could not find the installed app under /opt. Install the .deb first." >&2
  exit 1
fi

ln -sfn "$APP_DIR" /opt/hrms-server
echo "✓ App found at: $APP_DIR  (symlinked as /opt/hrms-server)"

USER_HOME=$(getent passwd "$RUN_USER" | cut -d: -f6)
DATA_DIR="$USER_HOME/.local/share/hospital-reception-management-system/server/databases"
if [ -d "$DATA_DIR" ] && [ -n "$(ls -A "$DATA_DIR" 2>/dev/null)" ]; then
  echo "✓ Existing data found for user '$RUN_USER' at: $DATA_DIR (will be reused, not reset)"
else
  echo "ℹ No existing data for user '$RUN_USER' yet — a fresh database will be created on first start."
fi

TEMPLATE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UNIT_PATH="/etc/systemd/system/hrms-server.service"
sed "s/__RUN_USER__/$RUN_USER/g" "$TEMPLATE_DIR/hrms-server.service.template" > "$UNIT_PATH"
chmod 644 "$UNIT_PATH"
echo "✓ Installed unit: $UNIT_PATH (User=$RUN_USER)"

systemctl daemon-reload
systemctl enable --now hrms-server.service

sleep 2
echo
echo "----------------------------------------------------------------------"
systemctl --no-pager status hrms-server.service || true
echo "----------------------------------------------------------------------"
echo "The server now runs in the background and will start automatically on every boot."
echo "Useful commands:"
echo "  systemctl status hrms-server     # is it running?"
echo "  journalctl -u hrms-server -f     # live logs"
echo "  sudo systemctl restart hrms-server"
echo "  sudo systemctl stop hrms-server   # e.g. to go back to the GUI app instead"
echo
echo "You can still open the desktop app icon as normal — it detects the service is already"
echo "running on port 8100 and connects to it instead of starting a second copy."
