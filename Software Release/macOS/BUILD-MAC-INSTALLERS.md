# macOS installers — build on a Mac, then place them here

The macOS `.dmg` installers **cannot be built on Windows** (they need Apple's tooling, which only
runs on macOS — electron-builder errors with *"Build for macOS is supported only on macOS"*). Build
them on a Mac, then the two `.dmg` files land in **this `macOS/` folder**.

## Easiest: one command (run on the Mac)

Copy both project folders + this `Software Release` folder to the Mac (keep the layout), then in a
Terminal:

```bash
bash "Software Release/macOS/build-mac-release.command"
```

(or make it double-clickable once: `chmod +x "Software Release/macOS/build-mac-release.command"`, then
double-click it in Finder.)

It installs deps, builds both apps, and **drops `HRMS Server 1.0.0.dmg` and `HRMS Client 1.0.0.dmg`
right here** with fresh checksums. That's it.

## Manual steps (if you prefer)

Copy both project folders to the Mac, then:

```bash
# 1) Server app  →  Hospital Reception Management System-1.0.0.dmg
cd hospital-reception-management-desktop
npm install && (cd server && npm install) && (cd interface && npm install)
npm run build-interface
npm run dist:mac

# 2) Client app  →  Hospital Reception Management System Client-1.0.0.dmg
cd ../hospital-reception-management-desktop-client
npm install && (cd interface && npm install)
npm run build-interface
npm run dist:mac
```

Each build writes its `.dmg` to that app's `dist/` folder. Copy both here and rename to match the
Windows set for consistency:

- `HRMS Server 1.0.0.dmg`
- `HRMS Client 1.0.0.dmg`

## Opening an unsigned .dmg on macOS
These builds are **not** signed/notarized with an Apple Developer ID, so Gatekeeper will warn on first
launch. To open: **right-click the app → Open**, or **System Settings → Privacy & Security → Open
Anyway**. (To remove the warning entirely you need an Apple Developer ID + notarization.)
