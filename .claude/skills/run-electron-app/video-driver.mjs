// Same REPL driver as driver.mjs, plus video recording (Playwright's bundled ffmpeg, HD WebM) and an
// isolated --user-data-dir (so it never collides with a real running instance's single-instance lock).
// Usage: node video-driver.mjs <app-dir> <video-out-dir> <user-data-dir>
import { _electron as electron } from 'playwright-core';
import * as readline from 'node:readline';
import * as fs from 'node:fs';
import * as path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');
const appArg = process.argv[2];
const videoDir = process.argv[3];
const userDataDir = process.argv[4];
if (!appArg || !videoDir || !userDataDir) {
  console.error('usage: node video-driver.mjs <app-dir> <video-out-dir> <user-data-dir>');
  process.exit(1);
}
const APP_DIR = path.resolve(REPO_ROOT, appArg);
fs.mkdirSync(videoDir, { recursive: true });

const SHOT_DIR = process.env.SCREENSHOT_DIR || '/tmp/shots';
fs.mkdirSync(SHOT_DIR, { recursive: true });

let app = null;
let page = null;

process.on('unhandledRejection', (err) => {
  console.log('(ignored mid-navigation error):', err?.message || err);
});

const electronBin = path.join(APP_DIR, 'node_modules/electron/dist/electron');

const COMMANDS = {
  async launch() {
    if (app) return console.log('already launched');
    if (!fs.existsSync(electronBin)) {
      return console.log('ERROR: electron binary missing at', electronBin);
    }
    app = await electron.launch({
      executablePath: electronBin,
      args: ['--no-sandbox', `--user-data-dir=${userDataDir}`, APP_DIR],
      recordVideo: { dir: videoDir, size: { width: 1366, height: 800 } },
      env: { ...process.env },
      timeout: 30_000,
    });
    console.log('process started, waiting for #root...');
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      for (const w of app.windows()) {
        try { await w.waitForSelector('#root', { timeout: 500 }); page = w; break; } catch { /* keep polling */ }
      }
      if (page) break;
      await new Promise((r) => setTimeout(r, 500));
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

  async click(sel) {
    if (!page) return console.log('ERROR: launch first');
    const r = await page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el) return 'NOT_FOUND';
      el.click(); return 'OK';
    }, sel);
    console.log('click', sel, '->', r);
  },

  async 'click-text'(text) {
    if (!page) return console.log('ERROR: launch first');
    const r = await page.evaluate((t) => {
      const els = [...document.querySelectorAll('button, a, [role="button"], li, td')];
      const el = els.find((e) => e.textContent?.trim() === t) ?? els.find((e) => e.textContent?.includes(t));
      if (!el) return 'NOT_FOUND';
      el.click(); return 'OK: ' + el.tagName;
    }, text);
    console.log('click-text', JSON.stringify(text), '->', r);
  },

  async focus(sel) {
    if (!page) return console.log('ERROR: launch first');
    const r = await page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el) return 'NOT_FOUND';
      el.focus(); return 'OK';
    }, sel);
    console.log('focus', sel, '->', r);
  },

  async type(text) { if (page) await page.keyboard.type(text, { delay: 30 }); },
  async press(key) { if (page) await page.keyboard.press(key); },
  async sleep(ms) { await new Promise((r) => setTimeout(r, parseInt(ms) || 1000)); },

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
      (s) => (s ? document.querySelector(s) : document.body)?.innerText ?? '(null)',
      sel || null,
    ));
  },

  async quit() {
    if (app) await app.close().catch(() => {});
    app = null; page = null;
    console.log('video files in', videoDir, ':', fs.readdirSync(videoDir).join(', '));
  },
  help() { console.log('commands:', Object.keys(COMMANDS).join(', ')); },
};

const stdin = fs.createReadStream(null, { fd: fs.openSync('/dev/stdin', 'r') });
const rl = readline.createInterface({ input: stdin, output: process.stdout, prompt: 'driver> ' });

rl.on('line', async (line) => {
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

console.log(`video-driver for ${appArg} - "help" for commands, "launch" to start`);
rl.prompt();
