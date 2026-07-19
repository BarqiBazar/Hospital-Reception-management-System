#!/bin/bash
#
# build-mac-release.command — RUN THIS ON A MAC.
#
# Builds the macOS .dmg installers for BOTH apps (Server + Client) and copies them into this
# `Software Release/macOS/` folder, next to this script. Double-click it in Finder, or run:
#     bash build-mac-release.command
#
# Requirements on the Mac: Node.js + npm installed, and both project folders present as siblings
# of the "Software Release" folder (the normal repo layout).
#
set -e

# This script lives in .../Software Release/macOS/ ; the projects are two levels up.
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
SERVER="$ROOT/hospital-reception-management-desktop"
CLIENT="$ROOT/hospital-reception-management-desktop-client"

echo "Root:   $ROOT"
echo "Output: $HERE"
echo

build_app () {
  local dir="$1" ; local label="$2"
  echo "==================================================="
  echo "  Building $label  ($dir)"
  echo "==================================================="
  cd "$dir"
  npm install
  [ -d server ] && (cd server && npm install)
  (cd interface && npm install)
  npm run build-interface
  npm run dist:mac
}

build_app "$SERVER" "HRMS Server"
build_app "$CLIENT" "HRMS Client"

echo
echo "Collecting .dmg files into $HERE ..."
# Copy the newest .dmg from each app's dist/ into this folder with clean names.
srv_dmg="$(ls -t "$SERVER/dist/"*.dmg 2>/dev/null | head -1 || true)"
cli_dmg="$(ls -t "$CLIENT/dist/"*.dmg 2>/dev/null | head -1 || true)"

[ -n "$srv_dmg" ] && cp "$srv_dmg" "$HERE/HRMS Server 1.0.0.dmg" && echo "  ✓ HRMS Server 1.0.0.dmg"
[ -n "$cli_dmg" ] && cp "$cli_dmg" "$HERE/HRMS Client 1.0.0.dmg" && echo "  ✓ HRMS Client 1.0.0.dmg"

# Refresh checksums for the mac installers.
if command -v shasum >/dev/null 2>&1; then
  ( cd "$HERE" && shasum -a 256 *.dmg > SHA256SUMS.txt 2>/dev/null || true )
fi

echo
echo "Done. The macOS installers are in: $HERE"
echo "(Unsigned build — to open on macOS: right-click the app → Open, or"
echo " System Settings → Privacy & Security → Open Anyway.)"
