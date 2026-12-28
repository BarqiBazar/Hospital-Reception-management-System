import { chromium } from 'playwright-core';
import * as fs from 'node:fs';

const url = process.argv[2];
const videoDir = process.argv[3];
const totalWaitMs = parseInt(process.argv[4] || '170000', 10);

fs.mkdirSync(videoDir, { recursive: true });

(async () => {
  const browser = await chromium.launch({
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
    executablePath: '/home/muzzamal-razzaq/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome',
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: videoDir, size: { width: 1280, height: 720 } },
  });
  const page = await context.newPage();
  await page.goto(url);
  console.log('loaded, waiting for VIDEO_ENDED title or timeout...');
  const deadline = Date.now() + totalWaitMs;
  while (Date.now() < deadline) {
    if ((await page.title()) === 'VIDEO_ENDED') { console.log('scene sequence ended'); break; }
    await new Promise((r) => setTimeout(r, 1000));
  }
  await context.close();
  await browser.close();
  console.log('DONE. files:', fs.readdirSync(videoDir).join(', '));
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
