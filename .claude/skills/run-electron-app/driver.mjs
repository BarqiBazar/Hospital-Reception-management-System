// REPL driver for the monorepo's Electron apps (desktop/client/ms/laboratory).
// Run on a real X/Wayland desktop (DISPLAY set) — no xvfb needed here.
// Designed for agents: wrap in tmux, send-keys commands, capture-pane output.
//
// Usage: node driver.mjs <app-dir>
//   app-dir is one of (relative to repo root):
//     hospital-reception-management-desktop-client
//     hospital-reception-management-desktop
//     hospital-ms-desktop
//     hospital-laboratory-desktop
import { _electron as electron } from 'playwright-core';
import * as readline from 'node:readline';
import * as fs from 'node:fs';
import * as path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');
const appArg = process.argv[2];
if (!appArg) {
  console.error('usage: node driver.mjs <app-dir>  (e.g. hospital-reception-management-desktop-client)');
  process.exit(1);
}
const APP_DIR = path.resolve(REPO_ROOT, appArg);
if (!fs.existsSync(path.join(APP_DIR, 'main.js'))) {
  console.error('ERROR: no main.js found in', APP_DIR);
  process.exit(1);
}

const SHOT_DIR = process.env.SCREENSHOT_DIR || '/tmp/shots';
fs.mkdirSync(SHOT_DIR, { recursive: true });

let app = null;
let page = null; // the window/webContents actually holding the React UI

// main.js swaps loading.html -> the real content on the SAME window. A
// waitForSelector/evaluate racing that navigation gets its JS context
// torn out from under it - Playwright surfaces that as an unhandled
// rejection ("Cannot find context with specified id"), not a catchable
// error on our await. Log it and keep going instead of crashing the REPL.
process.on('unhandledRejection', err => {
  console.log('(ignored mid-navigation error):', err?.message || err);
});

const electronBin = path.join(APP_DIR, 'node_modules/electron/dist/electron');

async function pickUiPage() {
  // loading.html is shown first, then main.js swaps it for the real
  // content via loadURL/loadFile on the SAME window — so there is
  // normally only ever one window, but we still wait for #root.
  const candidates = app.windows();
  for (const w of candidates) {
    try {
      await w.waitForSelector('#root', { timeout: 500 });
      return w;
    } catch { /* not this one, or not ready yet */ }
  }
  return app.firstWindow();
}

const COMMANDS = {
  async launch() {
    if (app) return console.log('already launched');
    if (!fs.existsSync(electronBin)) {
      return console.log('ERROR: electron binary missing at', electronBin, '- run npm install in', APP_DIR);
    }
    app = await electron.launch({
      executablePath: electronBin,
      args: ['--no-sandbox', APP_DIR],
      env: { ...process.env },
      timeout: 30_000,
    });
    console.log('process started, waiting for #root...');
    // main.js shows loading.html then swaps to the real UI. Poll for #root
    // on whichever window has it, instead of a blind sleep.
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      for (const w of app.windows()) {
        try {
          await w.waitForSelector('#root', { timeout: 500 });
          page = w;
          break;
        } catch { /* keep polling */ }
      }
      if (page) break;
      await new Promise(r => setTimeout(r, 500));
    }
    if (!page) {
      page = await app.firstWindow();
      console.log('WARNING: #root never appeared, falling back to firstWindow()');
    }
    console.log('launched.', app.windows().length, 'window(s):');
    for (const w of app.windows()) console.log(' ', w.url());
  },

  async ss(name) {
    if (!page) return console.log('ERROR: launch first');
    const f = path.join(SHOT_DIR, (name || `ss-${Date.now()}`) + '.png');
    await page.screenshot({ path: f });
    console.log('screenshot:', f);
  },

  // DOM click, not locator.click() — avoids any coordinate mismatch if the
  // window is resized or off-screen.
  async click(sel) {
    if (!page) return console.log('ERROR: launch first');
    const r = await page.evaluate(s => {
      const el = document.querySelector(s);
      if (!el) return 'NOT_FOUND';
      el.click(); return 'OK';
    }, sel);
    console.log('click', sel, '->', r);
  },

  async 'click-text'(text) {
    if (!page) return console.log('ERROR: launch first');
    const r = await page.evaluate(t => {
      const els = [...document.querySelectorAll('button, a, [role="button"]')];
      const el = els.find(e => e.textContent?.trim() === t)
              ?? els.find(e => e.textContent?.includes(t));
      if (!el) return 'NOT_FOUND';
      el.click(); return 'OK: ' + el.tagName;
    }, text);
    console.log('click-text', JSON.stringify(text), '->', r);
  },

  async focus(sel) {
    if (!page) return console.log('ERROR: launch first');
    const r = await page.evaluate(s => {
      const el = document.querySelector(s);
      if (!el) return 'NOT_FOUND';
      el.focus(); return 'OK';
    }, sel);
    console.log('focus', sel, '->', r);
  },

  async type(text)  { if (page) await page.keyboard.type(text, { delay: 30 }); },
  async press(key)  { if (page) await page.keyboard.press(key); },

  async wait(sel) {
    if (!page) return console.log('ERROR: launch first');
    try { await page.waitForSelector(sel, { timeout: 10_000 }); console.log('found:', sel); }
    catch { console.log('TIMEOUT:', sel); }
  },

  async eval(expr) {
    if (!page) return console.log('ERROR: launch first');
    try { console.log(JSON.stringify(await page.evaluate(expr))); }
    catch (e) { console.log('ERROR:', e.message); }
  },

  async text(sel) {
    if (!page) return console.log('ERROR: launch first');
    console.log(await page.evaluate(
      s => (s ? document.querySelector(s) : document.body)?.innerText ?? '(null)',
      sel || null));
  },

  async windows() {
    if (!app) return console.log('ERROR: launch first');
    for (const w of app.windows()) console.log(' ', w.url());
    const wcs = await app.evaluate(({ webContents }) =>
      webContents.getAllWebContents().map(w => ({ id: w.id, type: w.getType(), url: w.getURL() })));
    console.log('webContents:');
    for (const w of wcs) console.log(` [${w.id}] ${w.type}: ${w.url}`);
  },

  async quit() { if (app) await app.close().catch(() => {}); app = null; page = null; },
  help() { console.log('commands:', Object.keys(COMMANDS).join(', ')); },
};

// Electron steals stdin by default — read from the raw fd instead.
const stdin = fs.createReadStream(null, { fd: fs.openSync('/dev/stdin', 'r') });
const rl = readline.createInterface({ input: stdin, output: process.stdout, prompt: 'driver> ' });

rl.on('line', async line => {
  // Readline keeps emitting queued 'line' events while this handler is
  // still awaiting (e.g. all commands arrived at once via a heredoc) -
  // pause/resume so commands run strictly one at a time, in order.
  rl.pause();
  const [cmd, ...rest] = line.trim().split(/\s+/);
  if (!cmd) { rl.prompt(); rl.resume(); return; }
  const fn = COMMANDS[cmd];
  if (!fn) {
    console.log('unknown:', cmd, ' - try: help');
    rl.prompt(); rl.resume();
    return;
  }
  try { await fn(rest.join(' ')); } catch (e) { console.log('ERROR:', e.message); }
  if (cmd === 'quit') { rl.close(); process.exit(0); }
  rl.prompt();
  rl.resume();
});
rl.on('close', async () => { await COMMANDS.quit(); process.exit(0); });

console.log(`driver for ${appArg} - "help" for commands, "launch" to start`);
rl.prompt();
