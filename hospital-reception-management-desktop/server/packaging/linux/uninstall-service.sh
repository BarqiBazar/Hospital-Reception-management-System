#!/usr/bin/env bash
# Clean rollback: stops and removes the systemd service installed by install-service.sh. Does NOT
# touch the database, the .env file, or uninstall the .deb — only the background-service wiring.
# After this, the app goes back to normal: open it from the desktop icon like any other app.
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this with sudo: sudo $0" >&2
  exit 1
fi

UNIT_PATH="/etc/systemd/system/hrms-server.service"

if systemctl list-unit-files hrms-server.service >/dev/null 2>&1 && [ -f "$UNIT_PATH" ]; then
  echo "Stopping and disabling hrms-server.service..."
  systemctl stop hrms-server.service 2>/dev/null || true
  systemctl disable hrms-server.service 2>/dev/null || true
  rm -f "$UNIT_PATH"
  systemctl daemon-reload
  systemctl reset-failed hrms-server.service 2>/dev/null || true
  echo "✓ Service removed. The app's data and .env are untouched."
else
  echo "ℹ hrms-server.service was not installed — nothing to remove."
fi

if [ -L /opt/hrms-server ]; then
  rm -f /opt/hrms-server
  echo "✓ Removed /opt/hrms-server symlink."
fi

echo "Done. Launch the app from its desktop icon as usual — it will start its own backend again."
