/**
 * 中文标点挤压。
 *
 * 相邻的全角标点之间有两段空白：前一个的后半空白 + 后一个的前半空白。
 * 挤掉它们，行气才顺。但不能盲砍半个 em —— 不同字体的全角标点墨迹位置不一样：
 *
 *   宋体 SC 的「！」居中、繁体字体的「。，」居中、
 *   Apple 系统字体的引号是窄比例字形（根本没有空白可让）。
 *
 * 所以逐个字形用 canvas 量真实墨迹边界，没空白可让就不挤。
 *
 * 量测陷阱：Blink 的 actualBoundingBoxLeft/Right 报真实墨迹；
 * WebKit 报的是 advance box（只按溢出方向放大、从不缩小），
 * 覆盖整个 advance 的 box 说明不了任何事 —— 这时退回读像素。
 */

import { isSkipped } from './segment.js';

interface Ink {
  /** advance 宽度，em。 */
  w: number;
  /** 墨迹起点相对笔位置，em。 */
  l: number;
  /** 墨迹终点相对笔位置，em。 */
  r: number;
}

const CLOSING = '。，、；：！？）】》」』〉〕〗］｝”’…—';
const OPENING = '（【《「『〈〔〖［｛“‘';

const CW = 320;
const CH = 240;
const PEN = 100;
const BASE = 160;

let ctx: CanvasRenderingContext2D | null | undefined;

function context(): CanvasRenderingContext2D | null {
  if (ctx === undefined) {
    const c = document.createElement('canvas');
    c.width = CW;
    c.height = CH;
    ctx = c.getContext ? (c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | null) : null;
  }
  return ctx;
}

function measure(font: string, ch: string): Ink | null {
  const c = context();
  if (!c) return null;
  c.font = font;
  const m = c.measureText(ch);
  const w = m.width / 100;
  if (typeof m.actualBoundingBoxRight === 'number' && typeof m.actualBoundingBoxLeft === 'number') {
    const l = -m.actualBoundingBoxLeft / 100;
    const r = m.actualBoundingBoxRight / 100;
    // box 明显小于 advance，说明报的是真实墨迹
    if (l > 0.005 || r < w - 0.005) return { w, l, r };
  }
  return raster(c, ch, w);
}

/** 从像素里读墨迹边界：第一列与最后一列有真实覆盖的位置。 */
function raster(c: CanvasRenderingContext2D, ch: string, w: number): Ink | null {
  c.clearRect(0, 0, CW, CH);
  c.fillStyle = '#000';
  c.textBaseline = 'alphabetic';
  c.fillText(ch, PEN, BASE);
  let data: Uint8ClampedArray;
  try {
    data = c.getImageData(0, 0, CW, CH).data;
  } catch {
    return null;
  }
  let lo = CW;
  let hi = -1;
  for (let y = 0; y < CH; y++) {
    const row = y * CW * 4 + 3;
    for (let x = 0; x < CW; x++) {
      if ((data[row + x * 4] as number) > 24) {
        if (x < lo) lo = x;
        if (x > hi) hi = x;
      }
    }
  }
  if (hi < 0) return null;
  return { w, l: (lo - PEN) / 100, r: (hi + 1 - PEN) / 100 };
}

const isClosing = (c: string): boolean => CLOSING.includes(c);
const isOpening = (c: string): boolean => OPENING.includes(c);
const isPunct = (c: string): boolean => isClosing(c) || isOpening(c);

interface Hit {
  node: Text;
  index: number;
  ch: string;
  next: string;
}

function collectTextNodes(root: Element): Text[] {
  const out: Text[] = [];
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let t = w.nextNode(); t; t = w.nextNode()) {
    const text = t as Text;
    if (text.data.length === 0) continue;
    if (isSkipped(text, root)) continue;
    out.push(text);
  }
  return out;
}

/** 相邻的全角标点对。跨文本节点也算相邻。 */
function findPairs(nodes: Text[]): Hit[] {
  const hits: Hit[] = [];
  for (let n = 0; n < nodes.length; n++) {
    const node = nodes[n] as Text;
    const d = node.data;
    for (let i = 0; i < d.length; i++) {
      const ch = d[i] as string;
      if (!isPunct(ch)) continue;
      let next: string;
      if (i + 1 < d.length) {
        next = d[i + 1] as string;
      } else {
        const nn = nodes[n + 1];
        next = nn && nn.data.length > 0 ? (nn.data[0] as string) : '';
      }
      if (next && isPunct(next)) hits.push({ node, index: i, ch, next });
    }
  }
  return hits;
}

/** 清掉上一轮挤压留下的内联样式。span 保留，成惰性节点。 */
export function clearCompression(root: Element): void {
  const list = root.querySelectorAll<HTMLElement>('.yy-pz');
  for (let i = 0; i < list.length; i++) {
    const el = list[i] as HTMLElement;
    el.style.marginRight = '';
    el.removeAttribute('data-pz');
  }
}

/**
 * 按当前实际渲染字体做一轮挤压。
 * 换字体族之后要 clearCompression + applyCompression 重跑。
 */
export function applyCompression(root: Element, fontFamily: string): number {
  clearCompression(root);

  const nodes = collectTextNodes(root);
  const hits = findPairs(nodes);
  if (hits.length === 0) return 0;

  // measure() 内部按 100px 量测再除以 100 换算成 em，所以这里必须是 100px
  const font = `100px ${fontFamily}`;
  const cache = new Map<string, Ink | null>();
  const inkOf = (ch: string): Ink | null => {
    if (!cache.has(ch)) cache.set(ch, measure(font, ch));
    return cache.get(ch) ?? null;
  };

  // 每个节点里需要包的字符下标 → 挤压量（em）
  const plan = new Map<Text, Map<number, number>>();
  for (const h of hits) {
    const a = inkOf(h.ch);
    const b = inkOf(h.next);
    if (!a || !b) continue;
    // 前一个能给出的右空白 + 后一个能给出的左空白
    const giveA = isClosing(h.ch) ? Math.max(0, a.w - a.r) : 0;
    const giveB = isOpening(h.next) ? Math.max(0, b.l) : 0;
    const squeeze = Math.min(0.5, giveA + giveB);
    if (squeeze < 0.02) continue;
    let m = plan.get(h.node);
    if (!m) {
      m = new Map();
      plan.set(h.node, m);
    }
    const prev = m.get(h.index) ?? 0;
    if (squeeze > prev) m.set(h.index, squeeze);
  }

  let applied = 0;
  for (const [node, idxMap] of plan) {
    const parent = node.parentNode;
    if (!parent) continue;

    // 上一轮已经包过：直接改现有 span 的边距，不要再套一层
    if (parent.nodeType === 1 && (parent as Element).classList.contains('yy-pz')) {
      const amount = Math.max(...Array.from(idxMap.values()));
      const el = parent as HTMLElement;
      el.style.marginRight = `${(-amount).toFixed(3)}em`;
      el.setAttribute('data-pz', String(Math.round(amount * 1000) / 1000));
      applied++;
      continue;
    }

    const d = node.data;
    const frag = document.createDocumentFragment();
    let last = 0;
    const indices = Array.from(idxMap.keys()).sort((x, y) => x - y);
    for (const i of indices) {
      if (i > last) frag.appendChild(document.createTextNode(d.slice(last, i)));
      const span = document.createElement('span');
      span.className = 'yy-pz';
      const amount = idxMap.get(i) as number;
      span.setAttribute('data-pz', String(Math.round(amount * 1000) / 1000));
      span.style.marginRight = `${(-amount).toFixed(3)}em`;
      span.appendChild(document.createTextNode(d[i] as string));
      frag.appendChild(span);
      last = i + 1;
      applied++;
    }
    if (last < d.length) frag.appendChild(document.createTextNode(d.slice(last)));
    parent.replaceChild(frag, node);
  }

  return applied;
}
