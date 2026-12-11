import { describe, expect, it } from 'vitest';
import { buildIndex, wrapSentences } from '../src/segment';
import { search } from '../src/search';
import { sentenceText } from '../src/position';

function mount(html: string) {
  document.body.innerHTML = `<yy-content>${html}</yy-content>`;
  const root = document.querySelector('yy-content') as HTMLElement;
  wrapSentences(root);
  return buildIndex(root);
}

describe('全文搜索', () => {
  it('命中位置与句子序号对应', () => {
    const idx = mount('<p>第一句话。第二句话。第三句话。</p>');
    const hits = search(idx, '第二');
    expect(hits.length).toBe(1);
    expect(hits[0]!.text).toBe('第二');
    expect(sentenceText(idx, hits[0]!.start.s).includes('第二')).toBe(true);
  });

  it('跨句命中也能定位', () => {
    const idx = mount('<p>句末结尾。开头接续。</p>');
    // 「尾。开」横跨两句
    const hits = search(idx, '尾。开');
    expect(hits.length).toBe(1);
    expect(hits[0]!.start.s).not.toBe(hits[0]!.end.s);
  });

  it('纯 ASCII 大小写不敏感', () => {
    const idx = mount('<p>Hello world and hello again.</p>');
    expect(search(idx, 'hello').length).toBe(2);
  });

  it('命中带上下文', () => {
    const idx = mount('<p>前面一段文字，关键词在这里，后面还有文字。</p>');
    const hit = search(idx, '关键词')[0]!;
    expect(hit.before.length).toBeGreaterThan(0);
    expect(hit.after.length).toBeGreaterThan(0);
  });

  it('空查询返回空', () => {
    const idx = mount('<p>有内容。</p>');
    expect(search(idx, '')).toEqual([]);
    expect(search(idx, '   ')).toEqual([]);
  });

  it('limit 生效', () => {
    const idx = mount('<p>aa aa aa aa aa aa</p>');
    expect(search(idx, 'aa', 3).length).toBe(3);
  });
});
