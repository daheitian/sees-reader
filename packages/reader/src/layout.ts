/**
 * 分页几何与阅读位置锚点。
 *
 * 分页模式：
 *   <html> 是横向滚动容器，padding-left = padX；
 *   <body> 是恰好一页内容区的多列盒，列宽 colW、列距 2·padX，
 *   于是列距 + 列宽 = W / cols，一页正好 W 宽 —— 第 p 页起始于 scrollLeft = p·W。
 *   末尾插一组绝对定位的页标记，把 scrollWidth 精确撑到 pageCount·W，
 *   绕开各引擎对尾列 padding 的不同处理。
 *
 * 滚动模式：<body> 居中定宽，纵向滚动。
 *
 * 两种模式的正文 DOM 完全相同，只切换 CSS 与测量方式。
 */

import type { Anchor, Mode, Settings } from './types.js';
import type { SentenceIndex } from './segment.js';
import { rectOfPoint } from './position.js';

export interface LayoutState {
  /** 视口宽（px），也是分页模式下的页距。 */
  W: number;
  /** 视口高。 */
  H: number;
  /** 单栏宽度。 */
  colW: number;
  /** 第一栏相对页面左边缘的偏移（列居中时大于 padX）。 */
  inset: number;
  /** 每页栏数。 */
  cols: number;
  /** 总页数。滚动模式恒为 1。 */
  pageCount: number;
  mode: Mode;
}

export const state: LayoutState = { W: 0, H: 0, colW: 0, inset: 0, cols: 1, pageCount: 1, mode: 'paginated' };

let html: HTMLElement;
let body: HTMLElement;
let pagesEl: HTMLElement | null = null;

/**
 * @param doc     文档
 * @param content 正文容器（<yy-content>），多列盒就是它
 */
export function initLayout(doc: Document, content: HTMLElement): void {
  html = doc.documentElement;
  body = content;
  if (!pagesEl) {
    pagesEl = doc.createElement('yy-pages');
    pagesEl.setAttribute('aria-hidden', 'true');
    html.appendChild(pagesEl);
  }
}

/** 把几何参数写进 CSS 变量，然后测量页数。 */
export function measure(settings: Settings): LayoutState {
  state.mode = settings.mode;
  state.cols = settings.mode === 'paginated' ? settings.cols : 1;
  state.W = html.clientWidth;
  state.H = html.clientHeight;

  const padX = settings.padX;
  const padY = settings.padY;
  const slot = state.W / state.cols;

  // 列宽 = min(槽宽 - 2·padX, maxColW)。行太长读着累，超出就居中收窄。
  const colW = Math.max(120, Math.min(Math.floor(slot - 2 * padX), Math.floor(settings.maxColW)));
  state.colW = colW;
  // 列居中：inset 是第一栏相对页面左边缘的偏移
  const inset = Math.max(0, (slot - colW) / 2);
  state.inset = inset;
  // 列距 + 列宽 必须恒等于槽宽，否则页距就不是 W 了
  const gap = slot - colW;

  const s = html.style;
  s.setProperty('--yy-col-w', `${colW}px`);
  s.setProperty('--yy-col-gap', `${gap}px`);
  s.setProperty('--yy-inset', `${inset}px`);
  s.setProperty('--yy-cols', String(state.cols));
  s.setProperty('--yy-pad-x', `${padX}px`);
  s.setProperty('--yy-pad-y', `${padY}px`);
  html.setAttribute('data-yy-mode', settings.mode);

  if (settings.mode === 'paginated') {
    // 先清掉旧标记，避免上一次撑出来的宽度污染本次测量
    if (pagesEl) pagesEl.style.width = '0px';
    const total = Math.max(1, Math.round((body.scrollWidth - colW) / slot) + 1);
    state.pageCount = Math.max(1, Math.ceil(total / state.cols));
    if (pagesEl) pagesEl.style.width = `${state.pageCount * state.W}px`;
  } else {
    state.pageCount = 1;
    if (pagesEl) pagesEl.style.width = '0px';
  }

  return state;
}

/**
 * 视口坐标 → 内容坐标。
 *
 * 注意：根元素自己的 getBoundingClientRect() 已经随滚动偏移（等于 -scrollLeft），
 * 再减一次就把滚动量算了两遍。直接加滚动量即可。
 */
function contentX(clientX: number): number {
  return clientX + html.scrollLeft;
}
function contentY(clientY: number): number {
  return clientY + html.scrollTop;
}

export function currentPage(): number {
  if (state.mode !== 'paginated') return 0;
  return Math.min(state.pageCount - 1, Math.max(0, Math.round(html.scrollLeft / state.W)));
}

/** 某个视口矩形落在第几页。 */
export function pageOfRect(r: DOMRect): number {
  if (state.mode !== 'paginated') return 0;
  const x = contentX(r.left);
  return Math.min(state.pageCount - 1, Math.max(0, Math.floor(x / state.W)));
}

/** 某句话的起始片段落在第几页。 */
export function pageOfSentence(index: SentenceIndex, s: number): number {
  const frags = index.fragments[s];
  const el = frags && frags[0];
  if (!el) return 0;
  return pageOfRect(el.getBoundingClientRect());
}

/** 第 p 页上的第一句话。句子按文档顺序排列、页码单调不减，可以二分。 */
export function firstSentenceOfPage(index: SentenceIndex, p: number): number {
  let lo = 0;
  let hi = index.count - 1;
  let ans = index.count;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pageOfSentence(index, mid) >= p) {
      ans = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return Math.min(ans, Math.max(0, index.count - 1));
}

let animFrame = 0;

function tweenScroll(to: number, axis: 'x' | 'y', ms: number): void {
  cancelAnimationFrame(animFrame);
  if (ms <= 0) {
    if (axis === 'x') html.scrollLeft = to;
    else html.scrollTop = to;
    return;
  }
  const from = axis === 'x' ? html.scrollLeft : html.scrollTop;
  if (from === to) return;
  const t0 = performance.now();
  const step = (now: number): void => {
    const k = Math.min(1, (now - t0) / ms);
    const e = 1 - Math.pow(1 - k, 3);
    const v = from + (to - from) * e;
    if (axis === 'x') html.scrollLeft = v;
    else html.scrollTop = v;
    if (k < 1) animFrame = requestAnimationFrame(step);
  };
  animFrame = requestAnimationFrame(step);
}

export function scrollToPage(p: number, animated = true): number {
  if (state.mode !== 'paginated') return 0;
  const target = Math.min(state.pageCount - 1, Math.max(0, p));
  tweenScroll(target * state.W, 'x', animated ? 220 : 0);
  return target;
}

export function nextPage(animated = true): boolean {
  if (state.mode !== 'paginated') return false;
  if (currentPage() >= state.pageCount - 1) return false;
  scrollToPage(currentPage() + 1, animated);
  return true;
}

export function prevPage(animated = true): boolean {
  if (state.mode !== 'paginated') return false;
  if (currentPage() <= 0) return false;
  scrollToPage(currentPage() - 1, animated);
  return true;
}

/** 视口顶部在内容坐标系里的 y。 */
function topEdge(): number {
  return html.scrollTop;
}

/**
 * 记录当前阅读位置。
 * 分页模式取当前页的第一句；滚动模式取视口顶部往下看到的第一句。
 * dy 用视口坐标（相对视口顶部的像素），换字号后靠它做精细对齐。
 */
export function captureAnchor(index: SentenceIndex): Anchor | null {
  if (index.count === 0) return null;
  const top = topEdge();

  let s: number;
  if (state.mode === 'paginated') {
    s = firstSentenceOfPage(index, currentPage());
  } else {
    s = 0;
    let lo = 0;
    let hi = index.count - 1;
    let ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const el = index.fragments[mid]?.[0];
      if (!el) {
        lo = mid + 1;
        continue;
      }
      if (contentY(el.getBoundingClientRect().bottom) >= top) {
        ans = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    s = ans;
  }

  const r = rectOfPoint(index, { s, o: 0 });
  return { s, o: 0, dy: r ? r.top : 0 };
}

/**
 * 恢复到锚点。
 * 换字号、换纸张、换栏数之后调用 —— 句子序号不变，所以能回到同一行。
 */
export function restoreAnchor(index: SentenceIndex, a: Anchor | null): void {
  if (!a) return;
  if (state.mode === 'paginated') {
    scrollToPage(pageOfSentence(index, a.s), false);
    return;
  }
  const r = rectOfPoint(index, { s: a.s, o: a.o });
  if (!r) return;
  // 目标：滚动后该行顶部距视口顶部 a.dy
  tweenScroll(Math.max(0, html.scrollTop + r.top - a.dy), 'y', 0);
}

/** 把某句话滚到视口上三分之一处（笔记跳转、搜索命中用）。 */
export function scrollToSentence(index: SentenceIndex, s: number): void {
  if (state.mode === 'paginated') {
    scrollToPage(pageOfSentence(index, s), true);
    return;
  }
  const r = rectOfPoint(index, { s, o: 0 });
  if (!r) return;
  tweenScroll(Math.max(0, html.scrollTop + r.top - state.H / 3), 'y', 260);
}

/** 点 (clientX, clientY) 处的插入点。 */
export function caretRangeAt(doc: Document, x: number, y: number): Range | null {
  const d = doc as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  if (typeof d.caretRangeFromPoint === 'function') return d.caretRangeFromPoint(x, y);
  if (typeof d.caretPositionFromPoint === 'function') {
    const p = d.caretPositionFromPoint(x, y);
    if (!p) return null;
    const r = doc.createRange();
    r.setStart(p.offsetNode, p.offset);
    r.collapse(true);
    return r;
  }
  return null;
}
