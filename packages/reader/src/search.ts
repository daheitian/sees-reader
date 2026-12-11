/**
 * 全文搜索。
 *
 * 搜索不碰 DOM 结构，只走句子索引：
 * 把所有句子拼成一个连续字符串，同时记录每个 UTF-16 单元对应的 Point，
 * 于是跨句命中也能定位，且命中位置与划线用同一套坐标系。
 */

import type { Point } from './types.js';
import type { SentenceIndex } from './segment.js';
import { sentenceText } from './position.js';

export interface SearchHit {
  /** 命中起点。 */
  start: Point;
  /** 命中终点（末字符之后）。 */
  end: Point;
  /** 命中所在句。跨句命中取起始句。 */
  s: number;
  /** 命中的文字。 */
  text: string;
  /** 命中前的最多 18 字，用于结果列表的上下文。 */
  before: string;
  /** 命中后的最多 18 字。 */
  after: string;
}

const CTX = 18;

/** 全文搜索。limit 限制返回条数，避免超大命中集把 UI 卡住。 */
export function search(index: SentenceIndex, query: string, limit = 300): SearchHit[] {
  const q = query.trim();
  if (!q || index.count === 0) return [];

  // 纯 ASCII 查询做大小写不敏感；中文不需要，且 lower() 不改变 UTF-16 长度。
  const ci = /^[\x00-\x7F]+$/.test(q);
  const chars: string[] = [];
  const map: Point[] = [];
  for (let s = 0; s < index.count; s++) {
    const text = sentenceText(index, s);
    for (let o = 0; o < text.length; o++) {
      chars.push(text[o] as string);
      map.push({ s, o });
    }
  }
  const joined = chars.join('');
  const hay = ci ? joined.toLowerCase() : joined;
  const needle = ci ? q.toLowerCase() : q;

  const hits: SearchHit[] = [];
  let from = 0;
  while (hits.length < limit) {
    const at = hay.indexOf(needle, from);
    if (at < 0) break;
    const last = at + needle.length - 1;
    const a = map[at] as Point;
    const b = map[last] as Point;
    hits.push({
      start: a,
      end: { s: b.s, o: b.o + 1 },
      s: a.s,
      text: joined.slice(at, at + needle.length),
      before: joined.slice(Math.max(0, at - CTX), at),
      after: joined.slice(at + needle.length, at + needle.length + CTX),
    });
    from = at + 1; // 允许重叠命中，例如搜 "aa" 在 "aaa" 里应命中两处
  }
  return hits;
}
