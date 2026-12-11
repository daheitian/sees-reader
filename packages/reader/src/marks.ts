/**
 * 划线引擎 —— 三层绘制，永不改动书籍 DOM。
 *
 *   overlay   装饰线（双下划线 / 珍珠点 / 正弦波），按逐行矩形画矢量
 *   正文      借 CSS Custom Highlight API 改文字色，不插入任何节点
 *   underlay  背景色块，贴着字形的圆角盒，z-index 垫在文字下面
 *
 * 一旦往正文里插 <span>，重排、锚点失效、WebKit 与 Chromium 的渲染差异
 * 会同时找上门。所以全部走叠加层。
 */

import type { Box, Mark, MarkStyle, Point } from './types.js';
import { isFillStyle } from './types.js';
import type { SentenceIndex } from './segment.js';
import { rangeOf, sentenceLength } from './position.js';
import type { SearchHit } from './search.js';

interface HighlightCtor {
  new (...ranges: AbstractRange[]): unknown;
}
interface HighlightRegistry {
  set(name: string, h: unknown): void;
  delete(name: string): void;
}

function registry(): HighlightRegistry | null {
  const css = (window as unknown as { CSS?: { highlights?: HighlightRegistry } }).CSS;
  return css && css.highlights ? css.highlights : null;
}
function highlightCtor(): HighlightCtor | null {
  const H = (window as unknown as { Highlight?: HighlightCtor }).Highlight;
  return H ?? null;
}

/** Custom Highlight API 是否可用（Firefox 149 之前不可用，需降级到叠加层）。 */
export const hasHighlightApi = (): boolean => registry() !== null && highlightCtor() !== null;

let root: HTMLElement;
let under: HTMLElement;
let over: HTMLElement;
let styleEl: HTMLStyleElement | null = null;
let marks: Mark[] = [];
let activeId: string | null = null;
let selectionRange: Range | null = null;
let searchRanges: Range[] = [];

export function initMarks(doc: Document): void {
  root = doc.documentElement;
  under = doc.createElement('yy-under');
  under.setAttribute('aria-hidden', 'true');
  over = doc.createElement('yy-over');
  over.setAttribute('aria-hidden', 'true');
  root.appendChild(under);
  root.appendChild(over);
}

function toContent(r: DOMRect): Box {
  // 根元素的 getBoundingClientRect() 已随滚动偏移，不能再减一次
  return {
    x: r.left + root.scrollLeft,
    y: r.top + root.scrollTop,
    w: r.width,
    h: r.height,
  };
}

/**
 * Range 的逐行矩形。同一行上的多个片段合并成一个，行与行之间不合并 ——
 * 底色块和装饰线都按行画，行间留缝才好看。
 */
export function lineBoxes(r: Range): Box[] {
  const rects = r.getClientRects();
  const raw: Box[] = [];
  for (let i = 0; i < rects.length; i++) {
    const rc = rects[i] as DOMRect;
    if (rc.width < 0.5 || rc.height < 0.5) continue;
    raw.push(toContent(rc));
  }
  raw.sort((a, b) => a.y - b.y || a.x - b.x);

  const merged: Box[] = [];
  for (const b of raw) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.y - b.y) < 3 && Math.abs(last.h - b.h) < 8) {
      const right = Math.max(last.x + last.w, b.x + b.w);
      last.x = Math.min(last.x, b.x);
      last.w = right - last.x;
      last.h = Math.max(last.h, b.h);
    } else {
      merged.push({ ...b });
    }
  }
  return merged;
}

function svgEl(name: string, attrs: Record<string, string | number>): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const k of Object.keys(attrs)) el.setAttribute(k, String(attrs[k]));
  return el;
}

/** 装饰线：三种笔触，全部矢量，跨内核渲染一致。 */
function drawLine(target: SVGElement, b: Box, style: MarkStyle): void {  const y = b.y + b.h * 0.94;
  const x0 = b.x;
  const x1 = b.x + b.w;

  if (style === 'underline') {
    target.appendChild(
      svgEl('path', { d: `M${x0} ${y - 2} L${x1} ${y - 2} M${x0} ${y + 1.5} L${x1} ${y + 1.5}`, fill: 'none', 'stroke-width': 1.1, 'stroke-linecap': 'round' }),
    );
    return;
  }
  if (style === 'dotted') {
    target.appendChild(
      svgEl('path', { d: `M${x0} ${y} L${x1} ${y}`, fill: 'none', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-dasharray': '0.1 5.2' }),
    );
    return;
  }
  // wave：正弦波，周期 8px，振幅 1.8px
  const period = 8;
  const amp = 1.8;
  let d = `M${x0} ${y}`;
  for (let x = x0; x < x1; x += period / 2) {
    const nx = Math.min(x + period / 2, x1);
    const mid = (x + nx) / 2;
    const dir = Math.round((x - x0) / (period / 2)) % 2 === 0 ? -1 : 1;
    d += ` Q${mid} ${y + dir * amp * 2} ${nx} ${y}`;
  }
  target.appendChild(svgEl('path', { d, fill: 'none', 'stroke-width': 1.2, 'stroke-linecap': 'round' }));
}

function ensureSvg(target: HTMLElement): SVGSVGElement {
  let svg = target.querySelector('svg');
  if (!svg) {
    svg = svgEl('svg', { width: 1, height: 1 }) as SVGSVGElement;
    svg.style.cssText = 'position:absolute;top:0;left:0;width:1px;height:1px;overflow:visible';
    target.appendChild(svg);
  }
  return svg;
}

function fillBox(b: Box, style: string, id?: string, extra?: string): HTMLElement {
  const i = document.createElement('i');
  i.className = extra ? `yy-fill ${extra}` : 'yy-fill';
  i.setAttribute('data-style', style);
  if (id) i.setAttribute('data-id', id);
  const inset = 1.5;
  i.style.cssText = `left:${b.x + inset}px;top:${b.y + 1}px;width:${Math.max(0, b.w - inset * 2)}px;height:${Math.max(0, b.h - 2)}px`;
  return i;
}

function updateStyleSheet(): void {
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'yy-mark-styles';
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = hasHighlightApi()
    ? '::highlight(yy-active){color:var(--yy-mark-active-fg)}::highlight(yy-search){background:rgba(245,190,70,.55);border-radius:2px}'
    : '';
}

/** 搜索命中高亮：可用时用 Custom Highlight，否则退回 underlay 画背景。 */
export function setSearchHits(index: SentenceIndex, hits: SearchHit[]): void {
  const reg = registry();
  const H = highlightCtor();
  searchRanges = [];
  for (const hit of hits) {
    const r = rangeOf(index, hit.start, hit.end);
    if (r) searchRanges.push(r);
  }
  if (reg && H) {
    try {
      reg.delete('yy-search');
      if (searchRanges.length) reg.set('yy-search', new H(...searchRanges));
    } catch {
      /* 老内核忽略 */
    }
  }
  redraw(index);
}

function applyActiveHighlight(index: SentenceIndex): void {
  const reg = registry();
  const H = highlightCtor();
  if (!reg || !H) return;
  reg.delete('yy-active');
  if (!activeId) return;
  const m = marks.find((k) => k.id === activeId);
  if (!m) return;
  const r = rangeOf(index, m.start, m.end);
  if (!r) return;
  try {
    reg.set('yy-active', new H(r));
  } catch {
    /* 老内核不支持就算了，底色块仍然可见 */
  }
}

/** 重画全部叠加层。排版变化（字号、纸张、栏数）后必须调用。 */
export function redraw(index: SentenceIndex): void {
  under.textContent = '';
  over.textContent = '';
  const svg = ensureSvg(over);

  for (const m of marks) {
    const r = rangeOf(index, m.start, m.end);
    if (!r) continue;
    const boxes = lineBoxes(r);
    if (isFillStyle(m.style)) {
      for (const b of boxes) under.appendChild(fillBox(b, m.style, m.id, m.id === activeId ? 'yy-active' : undefined));
    } else {
      for (const b of boxes) {
        const g = svgEl('g', { 'data-style': m.style, 'data-id': m.id, class: m.id === activeId ? 'yy-active' : '' });
        drawLine(g, b, m.style);
        svg.appendChild(g);
      }
    }
  }

  if (selectionRange) {
    for (const b of lineBoxes(selectionRange)) under.appendChild(fillBox(b, 'selection'));
  }

  // 没有 Custom Highlight API 时，用 underlay 画搜索命中
  if (!hasHighlightApi()) {
    for (const r of searchRanges) {
      for (const b of lineBoxes(r)) under.appendChild(fillBox(b, 'search'));
    }
  }

  applyActiveHighlight(index);
}

export function setMarks(list: Mark[]): void {
  marks = list.slice();
}

export function getMarks(): Mark[] {
  return marks;
}

export function setActive(id: string | null): void {
  activeId = id;
}

/** 自绘选区（触屏屏蔽原生选区时用）。传 null 清除。 */
export function setSelectionRange(r: Range | null): void {
  selectionRange = r;
}

/** 命中测试：视口坐标 (x, y) 落在哪条划线上。 */
export function markAt(index: SentenceIndex, x: number, y: number): string | null {
  for (let i = marks.length - 1; i >= 0; i--) {
    const m = marks[i] as Mark;
    const r = rangeOf(index, m.start, m.end);
    if (!r) continue;
    const rects = r.getClientRects();
    for (let k = 0; k < rects.length; k++) {
      const rc = rects[k] as DOMRect;
      if (x >= rc.left - 2 && x <= rc.right + 2 && y >= rc.top - 2 && y <= rc.bottom + 2) return m.id;
    }
  }
  return null;
}

/** 划线的外接矩形（视口坐标），用于弹出想法气泡。 */
export function markRect(index: SentenceIndex, id: string): DOMRect | null {
  const m = marks.find((k) => k.id === id);
  if (!m) return null;
  const r = rangeOf(index, m.start, m.end);
  if (!r) return null;
  const rects = r.getClientRects();
  if (rects.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (let i = 0; i < rects.length; i++) {
    const rc = rects[i] as DOMRect;
    left = Math.min(left, rc.left);
    top = Math.min(top, rc.top);
    right = Math.max(right, rc.right);
    bottom = Math.max(bottom, rc.bottom);
  }
  return new DOMRect(left, top, right - left, bottom - top);
}

/** 把一条划线扩到整句。手指选不准时的补救。 */
export function expandToSentence(index: SentenceIndex, a: Point, b: Point): { start: Point; end: Point } {
  const first = Math.min(a.s, b.s);
  const last = Math.max(a.s, b.s);
  return { start: { s: first, o: 0 }, end: { s: last, o: sentenceLength(index, last) } };
}

export function ensureStyles(): void {
  updateStyleSheet();
}
