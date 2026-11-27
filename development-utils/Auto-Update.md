# Auto-update (Windows and Linux)

You upload a release to your website. The hospital's **server PC** downloads it. The **Super Admin** installs it on the
server, then allows the desks. Desks download from the server PC over the hospital network, so only the server PC needs
internet.

> **Status (27 Nov 2026):** automated tests pass; the real update library was run up to "ready to install"; a trial
> release built all Windows and Linux files; the packaged server ran on Windows and in Linux (WSL), without a window.
> **No setup file or package has been installed, and no update has been installed on any computer.** Do the test in
> "Before the first hospital" before you give this to anyone.

## One time, on your computer

1. **Make the signing keys:** `npm run update-keys`, and choose a passphrase (10 characters or more).
   - Private keys go to `<your home folder>/.hrms-release/`. **Back this folder up** and keep the passphrase safe.
     If both keys are lost, every computer must be installed by hand again.
   - Public keys are written to `shared/updater/keys.js`. Commit that file.
2. **Set your website address** in `shared/updater/config.js` (`WEBSITE`, must start with `https://`), then run
   `node scripts/sync-client.js`.

## Each release

1. `npm run release -- 1.2.0` (a higher number than last time). It runs the tests, builds Windows here and Linux in
   WSL Ubuntu, checks that no settings file or secret is inside, and signs the release.
2. Upload from `release/upload/`: **first** the folder `1.2.0/`, **last** the file `release.json`.
   Keep old version folders on the website: a server updated by hand fetches its desk files from its own version.
3. If this release stops older desks working correctly with the new server, raise `MIN_DESK_VERSION` in
   `hospital-reception-management-desktop/server/utils/appVersion.js` first.

Space needed on the website: about 1 GB per release (estimate).

## In the hospital

On the **server PC**, sign in as Super Admin: **System > Updates**.

1. Tick the kinds of desk computers, then **Check for update** and **Download**.
2. **Install** (choose a quiet time). Desks get a one minute warning. A copy of the data is saved before the new
   version opens it.
3. Sign in again and press **Allow desks**. Each desk downloads in the background and shows **Update now** on its
   sign-in screen (signed-in desks see a small box in the corner).

| Computer | Updates itself | At each update |
|---|---|---|
| Windows, installed "only for me" | Yes | Nothing extra |
| Windows, installed "all users" | Yes | Windows admin prompt. If it is cancelled, open the app again by hand |
| Linux AppImage | Yes | Nothing extra. The old file is kept as `.previous`. The folder must be writable |
| Linux `.deb` | Yes | Someone types the computer password. Refused if a system library is missing |
| Windows zip or Linux zip | No | Install with the setup file, `.deb` or AppImage |

## The first update-capable version is installed by hand

Version 1.1.0 or later must be installed by hand once on every computer: **server first**, then the desks.

Before installing on an existing **server**:

1. Close the app and copy the data folder somewhere safe.
2. Copy the old settings files too, in case the automatic move fails:
   `<program folder>/resources/app/server/.env` and `system-config.json`.
3. Install. Windows: if the old copy was installed "all users", choose "all users" again.
4. Check that the settings are now in the data folder, and that sync and blocked devices are as before.

Staff may have to sign in again. In the server log, check for the warning that **more than one administrator account**
exists, and make sure you know each one.

## Settings now live in the data folder

| | Data folder |
|---|---|
| Windows | `%APPDATA%\hospital-reception-management-system\server\` |
| Linux | `~/.local/share/hospital-reception-management-system/server/` |

`.env` and `system-config.json` are read from there and survive updates. A computer with no `.env` uses
`server/defaults.env` (local only). **Never put a secret in a file inside the program, and leave `JWT_SECRET` blank.**

## If an update goes wrong (going back)

The data copy is in the data folder, `backups/pre-update/from-<old>-to-<new>/` (the newest three are kept).

1. Close the app.
2. Install the previous version by hand.
3. Move the `databases` folder aside (do not delete it), and copy the `databases` folder from the data copy in its
   place.

**Everything entered after the update is not in the copy.**

## Before the first hospital (test on spare computers, never a live one)

On a Windows virtual PC (or Windows Sandbox with networking off) and on Ubuntu 22.04 and 24.04 virtual PCs, for both
`.deb` and AppImage:

1. Install the old version, add sample data, change a setting in `.env` and block a device.
2. Install the new version by hand. The settings and data must still be there.
3. Publish one more version on a test website (`HMS_UPDATE_WEBSITE=http://127.0.0.1:<port>` on the server PC),
   update the server from the screen, then allow the desks and update them.
4. Compare patient and transaction counts and totals. Try: cancelling the password prompt, switching the computer off
   during an update, and a nearly full disk.

## For developers

| Part | Where |
|---|---|
| Updater, the only copy to edit | `shared/updater/` (copied into the apps by `scripts/sync-client.js`) |
| Server routes for desks | `server/routes/updates.routes.js` |
| Screens | `interface/src/features/updates/` |
| Settings move and data copy | `server/utils/settingsFiles.js`, `server/utils/preUpdateBackup.js` |
| Carrying old settings over at install | `installers/installer.nsh`, `installers/linux-preinstall.sh` |
| Release and keys | `scripts/release.js`, `scripts/update-keys.js`, `scripts/set-version.js` |
| Tests | `server/test/updater/`, `interface/test/updateHelpers.test.js` |
