/**
 * 端到端校验：证明 M1 的两条验收标准成立。
 *
 *   1. 换字号、换纸张、换栏数、换翻页方式之后，划线不漂移
 *   2. 刷新之后回到同一行，划线还在原处
 *
 * 顺带验证分页几何、句子切分、持久化。
 *
 *   node scripts/verify.mjs
 *   node scripts/verify.mjs --shots   额外存截图到 .verify/
 */

import { createServer } from 'vite';
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const shots = process.argv.includes('--shots');
const shotDir = resolve(root, '.verify');

const results = [];
let failed = 0;

function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  if (!ok) failed++;
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const server = await createServer({
  root: resolve(root, 'apps/web'),
  configFile: resolve(root, 'apps/web/vite.config.ts'),
  server: { host: '127.0.0.1', port: 5179, strictPort: true },
  logLevel: 'error',
});
await server.listen();
const url = 'http://127.0.0.1:5179/';

// 优先用本机已装的 Chrome / Edge，省掉 Playwright 浏览器下载。
// 都没有时回落到 PLAYWRIGHT_BROWSERS_PATH 里的 chromium。
async function launch() {
  const args = ['--disable-dev-shm-usage', '--no-sandbox', '--disable-gpu'];
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launch({ channel, args });
    } catch {
      /* 试下一个 */
    }
  }
  return chromium.launch({ args });
}

const browser = await launch();
const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2 });
const page = await context.newPage();

const consoleErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
page.on('pageerror', (e) => consoleErrors.push(String(e)));

try {
  if (shots) await mkdir(shotDir, { recursive: true });

  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 20000 });
  await page.waitForTimeout(400);

  console.log('\n一、句子切分与分页几何');

  const base = await page.evaluate(() => {
    const r = window.__reader;
    const html = document.documentElement;
    return {
      sentences: r.sentenceCount,
      pages: r.pageCount,
      W: html.clientWidth,
      H: html.clientHeight,
      scrollWidth: html.scrollWidth,
      colW: getComputedStyle(html).getPropertyValue('--yy-col-w').trim(),
      sample: [0, 1, 2].map((s) => r.sentence(s)),
      firstPageText: (() => {
        const r0 = r.pointRect({ s: 0, o: 0 });
        return r0 ? { x: Math.round(r0.left), y: Math.round(r0.top) } : null;
      })(),
    };
  });

  check('句子已切分', base.sentences > 20, `${base.sentences} 句`);
  check('句子编号连续且有内容', base.sample.every((t) => t && t.length > 0), base.sample.map((t) => t.slice(0, 10)).join(' / '));
  check('内容分成多页', base.pages > 1, `${base.pages} 页`);
  check('页标记把滚动宽度撑到整页倍数', base.scrollWidth === base.pages * base.W, `scrollWidth=${base.scrollWidth}，pages×W=${base.pages * base.W}`);

  // 第 p 页起始于 scrollLeft = p·W（不带动效，直接落位）
  const pageJump = await page.evaluate(() => {
    const r = window.__reader;
    const html = document.documentElement;
    const out = [];
    for (const p of [1, 2]) {
      r.gotoPage(p, false);
      out.push({ p, left: html.scrollLeft, W: html.clientWidth });
    }
    r.gotoPage(0, false);
    return out;
  });
  check(
    '第 p 页起始于 scrollLeft = p·W',
    pageJump.every((j) => j.left === j.p * j.W),
    pageJump.map((j) => `p${j.p}→${j.left}`).join('，'),
  );

  console.log('\n二、划线不漂移');

  // 按实际句子长度挑三条划线：跨句、句中、句首（装饰线用）
  const made = await page.evaluate(() => {
    const r = window.__reader;
    const pick = (minLen, from = 0) => {
      for (let s = from; s < r.sentenceCount; s++) {
        const t = r.sentence(s);
        if (t.trim().length >= minLen) return { s, len: t.length };
      }
      return null;
    };
    const a = pick(8, 2);
    const b = pick(12, 12);
    const c = pick(10, 30);
    if (!a || !b || !c) return null;
    const m1 = r.addMark({ s: a.s, o: 0 }, { s: a.s + 1, o: 4 }, 'yellow', '跨句');
    const m2 = r.addMark({ s: b.s, o: 2 }, { s: b.s, o: Math.min(9, b.len - 1) }, 'blue', '');
    const m3 = r.addMark({ s: c.s, o: 0 }, { s: c.s, o: Math.min(5, c.len - 1) }, 'wave', '波浪');
    return [m1, m2, m3].map((m) => ({ id: m.id, start: m.start, end: m.end, text: r.markText(m) }));
  });

  check('划线已建立', !!made && made.length === 3);
  check('划线覆盖了文字', !!made && made.every((m) => m.text.trim().length > 0), made ? made.map((m) => m.text.slice(0, 10)).join(' / ') : '');

  const snapshot = () =>
    page.evaluate(() => {
      const r = window.__reader;
      const under = document.querySelector('yy-under');
      const over = document.querySelector('yy-over');
      return {
        marks: r.getMarks().map((m) => ({ id: m.id, start: m.start, end: m.end, style: m.style, text: r.markText(m) })),
        fills: under ? under.children.length : -1,
        lines: over ? over.querySelectorAll('g').length : -1,
        settings: r.getSettings(),
        page: r.currentPage,
        pages: r.pageCount,
      };
    });

  const before = await snapshot();
  check('底色块已绘制', before.fills >= 2, `${before.fills} 个色块`);
  check('装饰线已绘制', before.lines >= 1, `${before.lines} 条线`);

  const variants = [
    { label: '字号 20 → 28', patch: { size: 28 } },
    { label: '字号 28 → 15', patch: { size: 15 } },
    { label: '纸张 纸本 → 暗黑', patch: { paper: 'dark', size: 20 } },
    { label: '字体 宋体 → 楷体', patch: { font: 'kai' } },
    { label: '单栏 → 双栏', patch: { cols: 2 } },
    { label: '分页 → 滚动', patch: { mode: 'scrolled', cols: 1 } },
    { label: '滚动 → 分页', patch: { mode: 'paginated' } },
  ];

  for (const v of variants) {
    await page.evaluate((patch) => {
      const r = window.__reader;
      r.applySettings({ ...r.getSettings(), ...patch });
    }, v.patch);
    await page.waitForTimeout(260);
    const after = await snapshot();

    const sameText = after.marks.every((m, i) => m.text === before.marks[i].text);
    const samePoints = after.marks.every(
      (m, i) =>
        m.start.s === before.marks[i].start.s &&
        m.start.o === before.marks[i].start.o &&
        m.end.s === before.marks[i].end.s &&
        m.end.o === before.marks[i].end.o,
    );
    const drawn = after.fills >= 2 && after.lines >= 1;

    check(`${v.label} · 划线文字不变`, sameText);
    check(`${v.label} · 划线坐标不变`, samePoints);
    check(`${v.label} · 划线仍被绘制`, drawn, `色块 ${after.fills}，线 ${after.lines}，页数 ${after.pages}`);

    if (shots) await page.screenshot({ path: resolve(shotDir, `after-${variants.indexOf(v) + 1}.png`) });
  }

  console.log('\n三、叠加层位置正确');

  // 跳到每条划线所在的页，比对叠加层与文字的真实位置。
  // 这条断言专门防「画了但画错地方」—— 滚动量算错时第 0 页看不出问题。
  const placement = await page.evaluate(() => {
    const r = window.__reader;
    const out = [];
    for (const m of r.getMarks()) {
      const page = r.pageOfSentence(m.start.s);
      r.gotoPage(page, false);
      const want = r.markRect(m.id);
      const layer = document.querySelector(`yy-under [data-id="${m.id}"], yy-over [data-id="${m.id}"]`);
      const got = layer ? layer.getBoundingClientRect() : null;
      const overlap =
        want && got
          ? got.left < want.right + 4 &&
            got.right > want.left - 4 &&
            got.top < want.bottom + 4 &&
            got.bottom > want.top - 4
          : false;
      out.push({ id: m.id, page, style: m.style, want: want ? [Math.round(want.left), Math.round(want.top)] : null, got: got ? [Math.round(got.left), Math.round(got.top)] : null, overlap });
    }
    r.gotoPage(0, false);
    return out;
  });

  for (const p of placement) {
    check(`第 ${p.page + 1} 页 · ${p.style} 划线叠加层与文字重合`, p.overlap, `文字 ${JSON.stringify(p.want)}，叠加层 ${JSON.stringify(p.got)}`);
  }

  console.log('\n四、持久化与进度恢复');

  await page.evaluate(() => {
    const r = window.__reader;
    r.applySettings({ ...r.getSettings(), size: 20, paper: 'paper', font: 'serif', cols: 1, mode: 'paginated' });
  });
  await page.waitForTimeout(300);

  // 跳到第 3 页，记录进度
  const prog = await page.evaluate(() => {
    const r = window.__reader;
    r.gotoPage(2);
    return null;
  });
  await page.waitForTimeout(500);
  const savedAnchor = await page.evaluate(() => window.__reader.captureProgress());
  void prog;

  check('进度锚点已记录', !!savedAnchor && savedAnchor.s >= 0, savedAnchor ? `句子 ${savedAnchor.s}` : '');

  await page.waitForTimeout(400); // 等进度落库
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 20000 });
  await page.waitForTimeout(600);

  const reloaded = await page.evaluate(() => {
    const r = window.__reader;
    return {
      marks: r.getMarks().map((m) => ({ id: m.id, text: r.markText(m), style: m.style })),
      anchor: r.captureProgress(),
      page: r.currentPage,
      settings: r.getSettings(),
    };
  });

  check('刷新后划线还在', reloaded.marks.length === made.length, `${reloaded.marks.length} / ${made.length} 条`);
  check('刷新后划线文字一致', reloaded.marks.every((m, i) => m.text === made[i].text));
  check('刷新后回到同一行', reloaded.anchor && reloaded.anchor.s === savedAnchor.s, `锚点句子 ${reloaded.anchor?.s}，期望 ${savedAnchor?.s}`);
  check('刷新后设置还在', reloaded.settings.size === 20 && reloaded.settings.paper === 'paper');

  console.log('\n五、选区与导出');

  const sel = await page.evaluate(() => {
    const r = window.__reader;
    const target = document.querySelector('yy-content .s');
    if (!target) return null;
    const range = document.createRange();
    range.selectNodeContents(target);
    const s = document.getSelection();
    s.removeAllRanges();
    s.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    const m = r.addMarkFromSelection('pink', '从选区建的');
    return m ? { text: r.markText(m), note: m.note } : null;
  });
  check('从选区建划线', !!sel && sel.text.length > 0, sel ? `${sel.text.slice(0, 14)}…` : '');

  const md = await page.evaluate(() => {
    const r = window.__reader;
    const marks = r.getMarks();
    return marks.map((m) => `> ${r.markText(m)}`).join('\n');
  });
  check('导出内容可生成', md.length > 20, `${md.split('\n').length} 行`);

  console.log('\n六、搜索与导航');

  const found = await page.evaluate(() => {
    const r = window.__reader;
    const hits = r.find('标点', 50);
    return {
      count: hits.length,
      sample: hits[0] ? { text: hits[0].text, s: hits[0].start.s, before: hits[0].before, after: hits[0].after } : null,
      crossOK: hits.every((h) => h.text.length > 0),
    };
  });
  check('全文搜索命中', found.count > 0, `${found.count} 处，首个「${found.sample?.text}」在第 ${(found.sample?.s ?? 0) + 1} 句`);
  check('搜索结果带上下文', !!found.sample && found.sample.before.length > 0 && found.sample.after.length > 0);

  const highlight = await page.evaluate(() => {
    const r = window.__reader;
    const hits = r.find('标点', 8);
    r.showSearchHits(hits);
    const api = typeof CSS !== 'undefined' && 'highlights' in CSS;
    const reg = api && CSS.highlights.has('yy-search');
    const fallback = document.querySelectorAll('.yy-fill[data-style="search"]').length;
    r.showSearchHits([]);
    return { api, reg, fallback };
  });
  check('搜索命中被高亮', highlight.reg || highlight.fallback > 0, highlight.reg ? 'Custom Highlight API' : `${highlight.fallback} 个降级色块`);

  const navSetup = await page.evaluate(() => {
    const r = window.__reader;
    r.gotoPage(0, false);
    window.__navAnchor = r.captureProgress();
    const hits = r.find('标点', 50);
    if (!hits.length) return null;
    const last = hits[hits.length - 1].start.s;
    window.__navTarget = r.pageOfSentence(last);
    window.__navFrom = r.currentPage;
    r.goToSentence(last);
    return { from: window.__navFrom, target: window.__navTarget };
  });
  await page.waitForTimeout(500); // 等 220ms 翻页动画走完
  const navAfter = await page.evaluate(() => {
    const r = window.__reader;
    const to = r.currentPage;
    r.restoreProgress(window.__navAnchor);
    return { to, target: window.__navTarget, from: window.__navFrom };
  });
  await page.waitForTimeout(500);
  const navBack = await page.evaluate(() => window.__reader.currentPage);
  check(
    '搜索跳转与返回',
    !!navSetup && navAfter.to === navAfter.target && navBack === navSetup.from,
    navSetup ? `页 ${navSetup.from} → ${navAfter.to}(期望${navAfter.target}) → ${navBack}` : '无命中',
  );

  console.log('\n七、运行期错误');
  check('控制台无报错', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

  if (shots) await page.screenshot({ path: resolve(shotDir, 'final.png') });
} catch (err) {
  console.error('\n校验中断：', err);
  failed++;
} finally {
  await browser.close();
  await server.close();
}

console.log(`\n${results.length - failed} / ${results.length} 通过`);
if (failed > 0) {
  console.log('未通过：');
  for (const r of results.filter((x) => !x.ok)) console.log(`  · ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
  process.exit(1);
}
