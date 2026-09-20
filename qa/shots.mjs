// Star Tournaments · headless screenshot helper for QA receipts.
//   node qa/shots.mjs <outDir> "<hash route>=<file name>" ...
//   e.g. node qa/shots.mjs qa/receipts/before "#/admin/creators=creators"
// Needs the dev server (node ui/serve.mjs) and Google Chrome. Set CHROME_PATH
// or BASE_URL to override the defaults.
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

export const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
export const BASE = process.env.BASE_URL || 'http://localhost:5370';

export async function launch({ autoDialog = true } = {}) {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--force-prefers-reduced-motion', '--window-size=1440,1000', '--hide-scrollbars'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  if (autoDialog) page.on('dialog', (dialog) => dialog.accept());
  return { browser, page };
}

export async function open(page, hash) {
  await page.goto(`${BASE}/${hash}`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('#view > *');
  await new Promise((done) => setTimeout(done, 250));
}

export async function shot(page, outDir, name, { fullPage = true } = {}) {
  await mkdir(outDir, { recursive: true });
  const file = join(outDir, `${name}.png`);
  await page.screenshot({ path: file, fullPage });
  return file;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [outDir, ...pairs] = process.argv.slice(2);
  if (!outDir || !pairs.length) {
    console.error('usage: node qa/shots.mjs <outDir> "<hash>=<name>" ...');
    process.exit(2);
  }
  const { browser, page } = await launch();
  try {
    for (const pair of pairs) {
      const eq = pair.lastIndexOf('=');
      const hash = pair.slice(0, eq);
      const name = pair.slice(eq + 1);
      await open(page, hash);
      console.log(await shot(page, outDir, name));
    }
  } finally {
    await browser.close();
  }
}
