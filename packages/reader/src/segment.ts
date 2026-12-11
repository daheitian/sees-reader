/**
 * 把正文 DOM 切成句子片段。
 *
 * 每个句子片段是一个 `<span class="s" data-s="N">`。一个句子可能跨越多个
 * 行内元素（<em>、<a>、<ruby>），所以同一句会有多个片段，编号相同。
 *
 * 关键约束：只包 <span>，不改写、不移动、不删除任何原有节点。标签嵌套结构
 * 与出版方样式保持原样，这样排版结果跟原始 HTML 一致。
 */

import { segmentSentences } from './sentence.js';

/** 这些元素里的文本不参与断句，也不计入句内偏移。 */
const SKIP_TAGS = new Set(['RT', 'RP', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'MATH', 'AUDIO', 'VIDEO', 'IFRAME']);

/** 块级标签：句子不跨块边界。 */
const BLOCK_TAGS = new Set([
  'P', 'DIV', 'LI', 'TD', 'TH', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'FIGCAPTION', 'DD', 'DT', 'PRE', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'ASIDE',
  'MAIN', 'CAPTION', 'ADDRESS', 'SUMMARY', 'DETAILS', 'FORM', 'FIELDSET', 'LEGEND',
  'HR', 'TABLE', 'UL', 'OL', 'DL', 'FIGURE', 'NAV',
]);

/** 判断节点是否落在「跳过」子树里。 */
export function isSkipped(node: Node, root: Node): boolean {
  let p: Node | null = node.parentNode;
  while (p && p !== root) {
    if (p.nodeType === 1) {
      const el = p as Element;
      if (SKIP_TAGS.has(el.tagName)) return true;
      if (el.hasAttribute('data-yy-skip')) return true;
    }
    p = p.parentNode;
  }
  return false;
}

function nearestBlock(node: Node, root: Node): Element {
  let p: Node | null = node.parentNode;
  while (p && p !== root) {
    if (p.nodeType === 1 && BLOCK_TAGS.has((p as Element).tagName)) return p as Element;
    p = p.parentNode;
  }
  return root as Element;
}

interface Piece {
  s: number;
  start: number;
  end: number;
}

/**
 * 给 root 内的全部正文文本包上句子片段，返回句子总数。
 *
 * 句子编号严格按文档顺序递增 —— 这一点是位置模型成立的前提，
 * 页码定位、进度恢复、二分查找都依赖它。
 */
export function wrapSentences(root: Element): number {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const runs: Text[][] = [];
  let curBlock: Element | null = null;
  let curRun: Text[] = [];

  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const text = t as Text;
    if (isSkipped(text, root)) continue;
    if (text.data.length === 0) continue;
    const block = nearestBlock(text, root);
    if (block !== curBlock) {
      if (curRun.length) runs.push(curRun);
      curRun = [];
      curBlock = block;
    }
    curRun.push(text);
  }
  if (curRun.length) runs.push(curRun);

  let next = 0;

  for (const run of runs) {
    let full = '';
    const starts: number[] = [];
    for (const node of run) {
      starts.push(full.length);
      full += node.data;
    }

    const spans = segmentSentences(full);
    if (spans.length === 0) continue;

    // 每个文本节点被哪些句子切成了哪几段
    const pieces = new Map<Text, Piece[]>();
    for (let k = 0; k < spans.length; k++) {
      const { start, end } = spans[k] as { start: number; end: number };
      for (let m = 0; m < run.length; m++) {
        const node = run[m] as Text;
        const ns = starts[m] as number;
        const ne = ns + node.data.length;
        const a = Math.max(start, ns);
        const b = Math.min(end, ne);
        if (a >= b) continue;
        let arr = pieces.get(node);
        if (!arr) {
          arr = [];
          pieces.set(node, arr);
        }
        arr.push({ s: next + k, start: a - ns, end: b - ns });
      }
    }

    for (const [node, arr] of pieces) {
      const parent = node.parentNode;
      if (!parent) continue;
      const frag = document.createDocumentFragment();
      for (const p of arr) {
        const span = document.createElement('span');
        span.className = 's';
        span.setAttribute('data-s', String(p.s));
        span.appendChild(document.createTextNode(node.data.slice(p.start, p.end)));
        frag.appendChild(span);
      }
      parent.replaceChild(frag, node);
    }

    next += spans.length;
  }

  return next;
}

/** 句子索引：句子序号 → 该句的全部片段（按文档顺序）。 */
export interface SentenceIndex {
  count: number;
  fragments: HTMLElement[][];
}

export function buildIndex(root: Element): SentenceIndex {
  const fragments: HTMLElement[][] = [];
  const list = root.querySelectorAll<HTMLElement>('.s');
  for (let i = 0; i < list.length; i++) {
    const el = list[i] as HTMLElement;
    const s = parseInt(el.getAttribute('data-s') || '', 10);
    if (!(s >= 0)) continue;
    while (fragments.length <= s) fragments.push([]);
    (fragments[s] as HTMLElement[]).push(el);
  }
  return { count: fragments.length, fragments };
}
