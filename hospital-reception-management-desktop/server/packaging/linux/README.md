# Running the HMS server as a background service (Linux)

By default, the server starts only while the desktop app's window is open (`main.js` launches it
in-process). This folder makes it run **headless** instead — as a systemd service with no window,
starting automatically on boot and restarting itself if it ever crashes.

This is **optional**. The normal "open the app icon" way of running the server still works exactly as
before, and in fact the two cooperate: if the service is already running on port 8100, the desktop app
detects that and simply connects to it instead of starting a second copy.

## Install (on the Server PC, after installing the `.deb`)

```bash
cd "/opt/Hospital Reception Management System/resources/app/server/packaging/linux"
sudo ./install-service.sh
```

By default the service runs as whichever Linux user ran `sudo` (so it picks up that user's existing
data, if the GUI app was already used under that login). To run it as a specific user instead:

```bash
sudo ./install-service.sh --user reception
```

> **Why the user matters:** the database lives under `~/.local/share/hospital-reception-management-system/`
> of whichever Linux user the service runs as. Pick the same login that was already used with the GUI
> app, or a dedicated login for a brand-new install. The install script tells you which it's using and
> whether it found existing data there.

## Check it / watch logs

```bash
systemctl status hrms-server
journalctl -u hrms-server -f
```

## Stop it / go back to the GUI-only model

```bash
sudo systemctl stop hrms-server      # stop it for this session
sudo ./uninstall-service.sh          # remove the service entirely (clean rollback — data untouched)
```

## How it actually runs headless

`standalone.js` is a tiny launcher that calls the same `startServer()`/`stopServer()` the desktop app
uses — nothing about the server's behavior changes. The unit file runs it through the **already-installed
Electron binary** in `ELECTRON_RUN_AS_NODE=1` mode (Electron's documented "run as plain Node" switch),
specifically so the target machine needs **no separate Node.js installation** — everything required
already shipped inside the `.deb`.

## What this does NOT do

- Does not touch the database, `.env`, or any existing data.
- Does not open a firewall port by itself — if desks on other machines can't reach it, open 8100:
  `sudo ufw allow 8100/tcp` (see `development-utils/LAN-Server-Client-Setup.md`).
- Does not install anything for the **client** app — only the machine acting as the server needs this.
