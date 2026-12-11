import { beforeEach, describe, expect, it } from 'vitest';
import { buildIndex, wrapSentences } from '../src/segment';
import { domPoint, pointOf, rangeOf, sentenceLength, sentenceText, textNodes } from '../src/position';

function mount(html: string): HTMLElement {
  document.body.innerHTML = '';
  const root = document.createElement('yy-content');
  root.innerHTML = html;
  document.body.appendChild(root);
  wrapSentences(root);
  return root;
}

describe('句子片段', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('编号严格按文档顺序递增', () => {
    const root = mount('<p>第一句。第二句。</p><p>第三句。</p>');
    const idx = buildIndex(root);
    expect(idx.count).toBe(3);
    expect(sentenceText(idx, 0)).toBe('第一句。');
    expect(sentenceText(idx, 1)).toBe('第二句。');
    expect(sentenceText(idx, 2)).toBe('第三句。');
  });

  it('嵌套块里的句子也按文档顺序编号', () => {
    const root = mount('<div>甲<p>乙</p>丙</div>');
    const idx = buildIndex(root);
    const all = idx.fragments.map((frags) => frags.map((f) => f.textContent).join(''));
    expect(all).toEqual(['甲', '乙', '丙']);
  });

  it('跨行内元素的句子产生多个片段，编号相同', () => {
    const root = mount('<p>他说<em>很好</em>。然后走了。</p>');
    const idx = buildIndex(root);
    expect(idx.fragments[0]?.length).toBeGreaterThan(1);
    expect(sentenceText(idx, 0)).toBe('他说很好。');
    expect(sentenceText(idx, 1)).toBe('然后走了。');
  });

  it('不改动原有标签结构', () => {
    const root = mount('<p>甲<em>乙</em>丙。</p>');
    expect(root.querySelector('em')?.textContent).toBe('乙');
    expect(root.querySelectorAll('em').length).toBe(1);
  });

  it('ruby 注音不计入句内偏移', () => {
    const plain = mount('<p>排版两个字。</p>');
    const ruby = mount('<p><ruby>排版<rt>pái bǎn</rt></ruby>两个字。</p>');
    const ip = buildIndex(plain);
    const ir = buildIndex(ruby);
    expect(sentenceLength(ip, 0)).toBe(sentenceLength(ir, 0));
    expect(sentenceText(ir, 0)).toBe('排版两个字。');
  });

  it('脚注标记不计入句内偏移', () => {
    const a = mount('<p>正文在这里。</p>');
    const b = mount('<p>正文在这里。<sup data-yy-skip>[1]</sup></p>');
    const ia = buildIndex(a);
    const ib = buildIndex(b);
    expect(sentenceLength(ia, 0)).toBe(sentenceLength(ib, 0));
  });
});

describe('位置模型', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('Point ↔ DOM 往返一致', () => {
    const root = mount('<p>第一句。第二句。</p>');
    const idx = buildIndex(root);
    for (let s = 0; s < idx.count; s++) {
      const len = sentenceLength(idx, s);
      for (const o of [0, 1, Math.floor(len / 2), len]) {
        const d = domPoint(idx, { s, o });
        expect(d).not.toBeNull();
        const back = pointOf(idx, root, d!.node, d!.offset, true);
        expect(back).toEqual({ s, o });
      }
    }
  });

  it('跨片段句子的偏移连续', () => {
    const root = mount('<p>他说<em>很好</em>。然后走了。</p>');
    const idx = buildIndex(root);
    const nodes = textNodes(idx, 0);
    expect(nodes.length).toBeGreaterThan(1);
    // 偏移 2 位于「他说」末尾与「很好」开头之间 —— 是同一个文档位置，
    // 两种表示都合法，所以按取出的文字判断而不是按节点判断。
    const r = rangeOf(idx, { s: 0, o: 2 }, { s: 0, o: 4 });
    expect(r?.toString()).toBe('很好');
    // 跨片段的整句文字仍然完整
    expect(sentenceText(idx, 0)).toBe('他说很好。');
  });

  it('rangeOf 取出正确的文字', () => {
    const root = mount('<p>第一句。第二句。</p>');
    const idx = buildIndex(root);
    const r = rangeOf(idx, { s: 0, o: 1 }, { s: 1, o: 2 });
    expect(r?.toString()).toBe('一句。第二');
  });

  it('落在句子外的位置吸附到最近的句子边界', () => {
    const root = mount('<p>甲。</p><p> </p><p>乙。</p>');
    const idx = buildIndex(root);
    const gap = root.querySelectorAll('p')[1]?.firstChild as Text;
    const fwd = pointOf(idx, root, gap, 0, true);
    const back = pointOf(idx, root, gap, 0, false);
    expect(fwd).not.toBeNull();
    expect(back).not.toBeNull();
    expect(fwd!.s).toBeGreaterThanOrEqual(back!.s);
  });

  it('空文档不炸', () => {
    const root = mount('');
    const idx = buildIndex(root);
    expect(idx.count).toBe(0);
    expect(domPoint(idx, { s: 0, o: 0 })).toBeNull();
    expect(rangeOf(idx, { s: 0, o: 0 }, { s: 0, o: 1 })).toBeNull();
  });
});
