#!/bin/bash
# Linux packages for one release, built inside WSL Ubuntu on a copy of the project. Run by scripts/release.js.
#   release-linux.sh <project folder> <output folder> <version>
# No sudo. The project is only read.
set -euo pipefail
SRC=$1
OUT=$2
VER=$3
W=$HOME/hrms-release-build
NODEV=v20.18.1
mkdir -p "$W" "$OUT"; cd "$W"

if [ ! -x "$W/node/bin/node" ]; then
  echo "== node"
  curl -4 -fsSL --retry 3 "https://nodejs.org/dist/$NODEV/node-$NODEV-linux-x64.tar.xz" -o node.tar.xz
  curl -4 -fsSL --retry 3 "https://nodejs.org/dist/$NODEV/SHASUMS256.txt" -o node.sums
  [ "$(grep " node-$NODEV-linux-x64.tar.xz\$" node.sums | cut -d' ' -f1)" = "$(sha256sum node.tar.xz | cut -d' ' -f1)" ] || { echo "node checksum mismatch"; exit 1; }
  mkdir -p node && tar -xJf node.tar.xz -C node --strip-components=1
fi
export PATH="$W/node/bin:$PATH"
export NODE_OPTIONS="--dns-result-order=ipv4first"

for P in hospital-reception-management-desktop hospital-reception-management-desktop-client hospital-laboratory-desktop hospital-ms-desktop; do
  echo "== $P"
  rm -rf "${W:?}/$P"; mkdir -p "$W/$P"
  # No settings file ever leaves the Windows tree.
  tar -C "$SRC/$P" --exclude=./node_modules --exclude=./dist --exclude=./interface/node_modules --exclude=./interface/dist-lab \
      --exclude=./server/node_modules --exclude=./graphify-out --exclude=.env --exclude=.env.production --exclude=system-config.json \
      -cf - . | tar -C "$W/$P" -xf -
  cd "$W/$P"
  ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --no-audit --no-fund 2>&1 | tail -2
  if [ -d server ]; then (cd server && ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --omit=dev --no-audit --no-fund 2>&1 | tail -2); fi
  # One run per format, each in its own folder: the .deb run writes a "package-type" marker that must not end up in
  # the AppImage. The folders are outside the project, or one format would be packed inside the other.
  B="${W:?}/output"
  rm -rf "$B"
  for FORMAT in AppImage deb; do
    npx electron-builder build --linux "$FORMAT" --x64 --publish never --config.npmRebuild=false \
        "-c.directories.output=$B/$FORMAT" 2>&1 | tail -15
  done
  cp "$B"/AppImage/*.AppImage "$B"/deb/*.deb "$OUT/"
  # Kept for the release check: the unpacked apps.
  mkdir -p "$OUT/unpacked/$P"
  cp -r "$B/AppImage/linux-unpacked/resources" "$OUT/unpacked/$P/appimage"
  cp -r "$B/deb/linux-unpacked/resources" "$OUT/unpacked/$P/deb"
  cd "$W"
  rm -rf "${W:?}/$P" "${W:?}/output"              # each build needs a few GB: free it before the next
done
echo "== linux done"
