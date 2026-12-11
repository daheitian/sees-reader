/** 截搜索面板打开状态的图。 */
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({
  root: resolve(root, 'apps/web'),
  configFile: resolve(root, 'apps/web/vite.config.ts'),
  server: { host: '127.0.0.1', port: 5182, strictPort: true },
  logLevel: 'error',
});
await server.listen();
const browser = await chromium.launch({
  channel: 'msedge',
  args: ['--disable-dev-shm-usage', '--no-sandbox', '--disable-gpu'],
});
const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2 });
await page.goto('http://127.0.0.1:5182/', { waitUntil: 'load' });
await page.waitForFunction(() => window.__ready === true);
await page.click('button[data-act="search"]');
await page.fill('.search-field', '标点');
await page.waitForTimeout(500);
await page.screenshot({ path: resolve(root, '.verify/search.png') });
await browser.close();
await server.close();
console.log('ok');
