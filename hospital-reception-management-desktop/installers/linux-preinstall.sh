#!/bin/sh
# Runs before a new .deb is unpacked. Older versions kept the hospital's settings inside the program folder, which
# the upgrade replaces: save them first. The app copies them to its data folder at its next start.
set -e
SRC="/opt/Hospital Reception Management System/resources/app/server"
DST="/var/backups/hospital-reception-management-system"
for name in .env system-config.json; do
  if [ -f "$SRC/$name" ]; then
    mkdir -p "$DST"
    cp -p "$SRC/$name" "$DST/$name" || true
    chmod 0644 "$DST/$name" || true
  fi
done
exit 0
