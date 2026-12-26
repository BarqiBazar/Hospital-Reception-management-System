---
name: run-electron-app
description: Launch and drive any of this monorepo's four Electron desktop apps (hospital-reception-management-desktop-client, hospital-reception-management-desktop, hospital-ms-desktop, hospital-laboratory-desktop) to see a change working — click through the UI, type into forms, screenshot the result. Use when asked to start a desktop app, test it live, or confirm a UI change actually works.
---

All four apps share the same shape: one `BrowserWindow`, `loadFile("loading.html")`
first, then `main.js` swaps it for the real content (dev server or
`interface/dist/index.html`). One driver works for all of them.

This machine has a real desktop (`DISPLAY` is set to a real X/Wayland
session) — **no xvfb needed.** The app window actually appears on screen.

## Prerequisites

```bash
npm install -D playwright-core   # once, at the monorepo root
```

Each target app needs its interface already built (`interface/dist/index.html`
must exist) or a dev server running at `VITE_DEV_SERVER_URL` — same as
running it normally.

## Run (agent path)

The driver is a REPL: stdin commands -> Playwright actions. This
sandbox has no `tmux`, so drive it via a named pipe instead of
`tmux send-keys`. Single block, one Bash call, `run_in_background: true`
(the launch + UI render takes several seconds):

```bash
WORK=/tmp/claude-.../scratchpad   # use your own scratchpad dir
FIFO="$WORK/driver.fifo"; LOG="$WORK/driver.log"
rm -f "$FIFO" "$LOG"; mkfifo "$FIFO"
cat > "$WORK/drive.sh" <<'SCRIPT'
#!/bin/bash
cd /path/to/Hospital-Reception-management-System
FIFO=".../driver.fifo"; LOG=".../driver.log"
node .claude/skills/run-electron-app/driver.mjs <app-dir> < "$FIFO" > "$LOG" 2>&1 &
exec 3>"$FIFO"
wait_for() { local p="$1" t="$2" s=$(date +%s); while ! grep -q "$p" "$LOG"; do sleep 0.3; [ $(($(date +%s)-s)) -gt "$t" ] && return 1; done; }
wait_for "driver>" 10
echo "launch" >&3
wait_for "launched\.\|ERROR" 35
sleep 1
echo "ss 01-landing" >&3
wait_for "screenshot:" 10
echo "quit" >&3
sleep 2
exec 3>&-
echo DONE >> "$LOG"
SCRIPT
chmod +x "$WORK/drive.sh"
```
Then run `"$WORK/drive.sh"` with the Bash tool's `run_in_background: true`,
wait for the task-notification, then `cat "$LOG"` and `Read` the
screenshot from `/tmp/shots/`.

**If `tmux` IS available** (e.g. a different container), the simpler
classic pattern works too:
```bash
tmux new-session -d -s app -x 200 -y 50
tmux send-keys -t app 'node .claude/skills/run-electron-app/driver.mjs <app-dir>' Enter
tmux send-keys -t app 'launch' Enter
tmux send-keys -t app 'ss landing' Enter
tmux capture-pane -t app -p
```

### Why a FIFO, not a heredoc

A heredoc (`node driver.mjs app <<'EOF' ... EOF`) delivers all lines in
one stdin chunk. Node's readline parses a multi-line chunk into several
`'line'` events **synchronously in the same tick**, before an `await`
inside the first handler gets a chance to run — so `launch` never
finishes before `quit` fires. A FIFO with separate `echo "cmd" >&3`
writes (one per shell step, with `sleep`/`wait_for` between) delivers
one line per `'data'` event, which the driver's pause/resume handling
relies on. Confirmed by testing: heredoc executed all 5 commands
before `launch` resolved; FIFO ran them in order correctly.

### Commands

| command | what it does |
|---|---|
| `launch` | launch the app, poll for `#root` on whichever window gets it |
| `ss [name]` | screenshot -> `/tmp/shots/<name>.png` (override: `SCREENSHOT_DIR`) |
| `click <css-sel>` | click element via `el.click()` (DOM, not coordinates) |
| `click-text <text>` | click button/link/`[role=button]` containing text |
| `focus <css-sel>` | focus element (needed before `type`) |
| `type <text>` / `press <key>` | keyboard input |
| `wait <css-sel>` | wait up to 10s for an element |
| `eval <js>` | evaluate expression in the page, print JSON |
| `text [css-sel]` | print `innerText` (whole body if no selector) |
| `windows` | list windows + webContents (only ever one here, but still handy) |
| `quit` | close app, exit |

## Run (human path)

```bash
npm run dev:client   # hot-reload dev mode, opens a real window you click yourself
npm run dev:desktop
npm run dev:ms
npm run launch --prefix hospital-laboratory-desktop
```

## Verified

Launched `hospital-reception-management-desktop-client`, landed on
`#/admin/login` (real login screen — "Reception Desk · connected to
http://localhost:8100"), clicked + focused + typed into the username
field, screenshotted both states. All four apps share main.js's
`loadFile("loading.html")` -> `loadURL`/`loadFile` swap, so the same
driver applies to the other three — re-verify per-app selectors differ
(login screen text, routes) if you drive one of them for the first time.

## Gotchas

- **Mid-navigation context loss.** `main.js` swaps `loading.html` for
  the real content on the *same* window. A `waitForSelector`/`evaluate`
  racing that swap gets its JS execution context torn out from under
  it. Playwright surfaces this as an **unhandled rejection**
  (`ProtocolError: Cannot find context with specified id`), not a
  catchable error on your `await` — it crashes the whole Node process
  if unguarded. The driver installs a global `process.on('unhandledRejection', ...)`
  that logs and continues instead of crashing. Don't remove it.
- **`#root` not `firstWindow()`.** There's only one `BrowserWindow`
  across all four apps, but it briefly shows `loading.html` (no
  `#root`) before swapping — `launch` polls every 500ms until `#root`
  exists rather than guessing a sleep duration.
- **Each app needs its own `interface/dist` built**, or a Vite dev
  server up at the port `VITE_DEV_SERVER_URL` points to — otherwise
  `main.js` throws "Index file not found" and the window stays blank.
- **`--no-sandbox` is required** even on a real desktop with this repo's
  Electron version/user namespace setup — omit it and `electron.launch()`
  hangs or errors depending on kernel sandboxing config.

## Troubleshooting

- **Launch timeout (30s), window stays on `loading.html`:** interface
  not built — `npm run build:client` (or `build:desktop`/`build:ms`/
  `build:lab`) first, or point `VITE_DEV_SERVER_URL` at a running Vite
  dev server.
- **"ERROR: electron binary missing":** `npm install --prefix <app-dir>`
  hasn't been run for that app yet.
- **Driver process lingers after a failed run:** `pkill -f driver.mjs`
  — it's a plain `node` process, nothing exotic to clean up.
