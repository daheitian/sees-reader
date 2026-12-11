/**
 * 位置 ↔ DOM 的双向映射。
 *
 * Point { s, o } 里，o 是「该句全部正文文本节点按文档顺序的 UTF-16 长度累加」。
 * 跳过 ruby 注音、脚注标记等非正文节点 —— 这是两端偏移一致的关键。
 */

import type { Point } from './types.js';
import { isSkipped, type SentenceIndex } from './segment.js';

export interface DomPoint {
  node: Text;
  offset: number;
}

/** 一句话的全部正文文本节点，按文档顺序。 */
export function textNodes(index: SentenceIndex, s: number): Text[] {
  const frags = index.fragments[s];
  if (!frags || frags.length === 0) return [];
  const out: Text[] = [];
  for (const f of frags) {
    // 快路径：单文本子节点
    if (f.childNodes.length === 1 && f.firstChild && f.firstChild.nodeType === 3) {
      out.push(f.firstChild as Text);
      continue;
    }
    const w = document.createTreeWalker(f, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      const text = t as Text;
      if (text.data.length === 0) continue;
      if (isSkipped(text, f)) continue;
      out.push(text);
    }
  }
  return out;
}

/** 一句话的纯文本。 */
export function sentenceText(index: SentenceIndex, s: number): string {
  return textNodes(index, s)
    .map((t) => t.data)
    .join('');
}

/** 句子长度（UTF-16）。 */
export function sentenceLength(index: SentenceIndex, s: number): number {
  let n = 0;
  for (const t of textNodes(index, s)) n += t.data.length;
  return n;
}

/** 在一组文本节点里按累计偏移定位。 */
export function domPointInNodes(nodes: Text[], offset: number): DomPoint | null {
  if (nodes.length === 0) return null;
  let rest = Math.max(0, offset);
  for (const n of nodes) {
    if (rest <= n.data.length) return { node: n, offset: rest };
    rest -= n.data.length;
  }
  const last = nodes[nodes.length - 1] as Text;
  return { node: last, offset: last.data.length };
}

/** Point → DOM 位置。 */
export function domPoint(index: SentenceIndex, p: Point): DomPoint | null {
  return domPointInNodes(textNodes(index, p.s), p.o);
}

/** 两个 Point 之间的 Range。 */
export function rangeOf(index: SentenceIndex, a: Point, b: Point): Range | null {
  const da = domPoint(index, a);
  const db = domPoint(index, b);
  if (!da || !db) return null;
  const r = document.createRange();
  try {
    r.setStart(da.node, da.offset);
    r.setEnd(db.node, db.offset);
  } catch {
    return null;
  }
  return r.collapsed ? null : r;
}

/** Point 的字面值（用于比较、排序）。 */
export function pointKey(p: Point): string {
  return `${p.s}:${p.o}`;
}

export function comparePoints(a: Point, b: Point): number {
  if (a.s !== b.s) return a.s - b.s;
  return a.o - b.o;
}

const SKIP_FALLBACK = new Set(['RT', 'RP', 'SCRIPT', 'STYLE']);

function nearestFragment(node: Node, root: Element): HTMLElement | null {
  let p: Node | null = node.nodeType === 1 ? (node as Element) : node.parentNode;
  while (p && p !== root) {
    if (p.nodeType === 1) {
      const el = p as Element;
      if (el.classList.contains('s')) return el as HTMLElement;
      if (SKIP_FALLBACK.has(el.tagName)) return null;
    }
    p = p.parentNode;
  }
  return null;
}

/** 把任意 DOM 位置规整成一个文本节点位置。 */
function resolveText(node: Node, offset: number, forward: boolean): DomPoint | null {
  if (node.nodeType === 3) return { node: node as Text, offset: Math.min(offset, (node as Text).data.length) };
  const children = node.childNodes;
  const start: Node | null = forward
    ? offset < children.length
      ? (children[offset] as Node)
      : null
    : offset > 0
      ? (children[offset - 1] as Node)
      : null;
  const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  if (start) {
    if (start.nodeType === 3) {
      const t = start as Text;
      return { node: t, offset: forward ? 0 : t.data.length };
    }
    w.currentNode = start;
    if (forward) {
      const t = w.nextNode();
      return t ? { node: t as Text, offset: 0 } : null;
    }
    let last: Text | null = null;
    const inner = document.createTreeWalker(start, NodeFilter.SHOW_TEXT);
    for (let t = inner.nextNode(); t; t = inner.nextNode()) last = t as Text;
    if (last) return { node: last, offset: last.data.length };
    const prev = w.previousNode();
    return prev ? { node: prev as Text, offset: (prev as Text).data.length } : null;
  }
  w.currentNode = node;
  if (forward) {
    const t = w.nextNode();
    return t ? { node: t as Text, offset: 0 } : null;
  }
  let last: Text | null = null;
  for (let t = w.nextNode(); t; t = w.nextNode()) last = t as Text;
  return last ? { node: last, offset: last.data.length } : null;
}

/**
 * DOM 位置 → Point。
 *
 * 落在句子外（纯空白、跳过元素内部）时吸附到最近的句子边界：
 * forward=true 取下一个句子开头，false 取上一个句子结尾。
 */
export function pointOf(
  index: SentenceIndex,
  root: Element,
  node: Node,
  offset: number,
  forward = true,
): Point | null {
  const t = resolveText(node, offset, forward);
  if (!t) return null;

  const frag = nearestFragment(t.node, root);
  if (frag) {
    const s = parseInt(frag.getAttribute('data-s') || '', 10);
    if (s >= 0) {
      const nodes = textNodes(index, s);
      let o = 0;
      for (const n of nodes) {
        if (n === t.node) return { s, o: o + Math.min(t.offset, n.data.length) };
        o += n.data.length;
      }
      return { s, o };
    }
  }

  // 落在句子外：二分找最近的句子片段
  const flat: HTMLElement[] = [];
  for (const arr of index.fragments) for (const f of arr) flat.push(f);
  if (flat.length === 0) return null;

  const probe = document.createRange();
  try {
    probe.setStart(t.node, t.offset);
    probe.collapse(true);
  } catch {
    return null;
  }

  let lo = 0;
  let hi = flat.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = document.createRange();
    r.selectNode(flat[mid] as HTMLElement);
    if (r.compareBoundaryPoints(Range.START_TO_START, probe) <= 0) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  const pick = forward ? Math.min(ans + 1, flat.length - 1) : Math.max(ans, 0);
  const el = flat[pick] as HTMLElement;
  const s = parseInt(el.getAttribute('data-s') || '', 10);
  if (!(s >= 0)) return null;
  return { s, o: forward ? 0 : sentenceLength(index, s) };
}

/** 位置所在行的视口矩形。空 Range 取不到时退回片段元素。 */
export function rectOfPoint(index: SentenceIndex, p: Point): DOMRect | null {
  const d = domPoint(index, p);
  if (d) {
    const r = document.createRange();
    try {
      const len = d.node.data.length;
      const a = Math.min(d.offset, Math.max(0, len - 1));
      r.setStart(d.node, a);
      r.setEnd(d.node, Math.min(len, a + 1));
      const rects = r.getClientRects();
      if (rects.length > 0) {
        const first = rects[0] as DOMRect;
        if (first.width > 0 || first.height > 0) return first;
      }
    } catch {
      /* 落到下面的兜底 */
    }
  }
  const frags = index.fragments[p.s];
  const el = frags && frags[0];
  return el ? el.getBoundingClientRect() : null;
}
