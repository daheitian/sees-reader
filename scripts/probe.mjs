/** 窄屏布局探针：看图标栏是否压住正文首字。 */
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({
  root: resolve(root, 'apps/web'),
  configFile: resolve(root, 'apps/web/vite.config.ts'),
  server: { host: '127.0.0.1', port: 5181, strictPort: true },
  logLevel: 'error',
});
await server.listen();
const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});

const results = [];
for (const [w, h, tag] of [
  [390, 844, 'phone'],
  [768, 1024, 'tablet'],
  [1180, 820, 'laptop'],
]) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('http://127.0.0.1:5181/', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__reader && window.__reader.sentenceCount > 0);
  await page.waitForTimeout(500);
  const m = await page.evaluate(() => {
    const content = document.querySelector('yy-content');
    const rail = document.querySelector('.rail');
    const p = content?.querySelector('p, h1, h2');
    const cr = p?.getBoundingClientRect();
    const rr = rail?.getBoundingClientRect();
    const cs = content ? getComputedStyle(content) : null;
    return {
      padX: getComputedStyle(document.documentElement).getPropertyValue('--yy-pad-x').trim(),
      contentLeft: cr ? Math.round(cr.left) : null,
      railRect: rr ? { l: Math.round(rr.left), r: Math.round(rr.right), t: Math.round(rr.top), b: Math.round(rr.bottom) } : null,
      collides: !!(cr && rr && cr.left < rr.right && cr.right > rr.left && cr.top < rr.bottom && cr.bottom > rr.top),
      lineWidth: cs ? cs.getPropertyValue('--yy-col-w').trim() : null,
    };
  });
  await page.screenshot({ path: resolve(root, `.verify/layout-${tag}.png`) });
  results.push({ tag, w, h, padX: m.padX, contentLeft: m.contentLeft, rail: m.railRect, collides: m.collides, lineWidth: m.lineWidth, errors });
  await page.close();
}
await browser.close();
await server.close();
console.log(JSON.stringify(results, null, 2));
