import { describe, expect, it } from 'vitest';
import { segmentSentences, type Span } from '../src/sentence';

function texts(src: string): string[] {
  return segmentSentences(src).map((s) => src.slice(s.start, s.end));
}

/** 区间必须首尾相接、无缝覆盖全文 —— 这是位置模型成立的前提。 */
function assertSeamless(src: string, spans: Span[]): void {
  let at = 0;
  for (const s of spans) {
    expect(s.start).toBe(at);
    expect(s.end).toBeGreaterThan(s.start);
    at = s.end;
  }
  expect(at).toBe(src.length);
}

describe('断句', () => {
  it('空文本不产生句子', () => {
    expect(segmentSentences('')).toEqual([]);
  });

  it('中文句末标点断句', () => {
    expect(texts('他说好。她说不好。')).toEqual(['他说好。', '她说不好。']);
  });

  it('收尾标点归属前一句', () => {
    expect(texts('他说：“这样好。”然后走了。')).toEqual(['他说：“这样好。”', '然后走了。']);
  });

  it('括号内部不断句', () => {
    expect(texts('（他说好。她也说好。）外面下雨了。')).toEqual(['（他说好。她也说好。）', '外面下雨了。']);
  });

  it('连续句末标点不产生空句', () => {
    expect(texts('真的吗？！太好了……')).toEqual(['真的吗？！', '太好了……']);
  });

  it('句末空白并入前一句，保证无缝覆盖', () => {
    const src = '第一句。 第二句。';
    const spans = segmentSentences(src);
    assertSeamless(src, spans);
    expect(texts(src)).toEqual(['第一句。 ', '第二句。']);
  });

  it('小数不断句', () => {
    expect(texts('圆周率约等于 3.14 这个值。')).toEqual(['圆周率约等于 3.14 这个值。']);
  });

  it('域名与路径不断句', () => {
    expect(texts('见 example.com/a.b 这个地址。')).toEqual(['见 example.com/a.b 这个地址。']);
  });

  it('姓名缩写不断句', () => {
    expect(texts('J. K. Rowling 写了它。')).toEqual(['J. K. Rowling 写了它。']);
  });

  it('英文句点后须有空白才断句', () => {
    expect(texts('One. Two.')).toEqual(['One. ', 'Two.']);
    expect(texts('Hello.World')).toEqual(['Hello.World']);
  });

  it('无标点长文本兜底切分', () => {
    const src = '字'.repeat(900);
    const spans = segmentSentences(src);
    assertSeamless(src, spans);
    expect(spans.length).toBeGreaterThan(1);
    for (const s of spans) expect(s.end - s.start).toBeLessThanOrEqual(410);
  });

  it('全文无缝覆盖（含混排）', () => {
    const src = '他说：“A. B. 很好。”Then 3.14 出现了……真的？';
    assertSeamless(src, segmentSentences(src));
  });

  it('只含空白时整段成一句', () => {
    const src = '   ';
    assertSeamless(src, segmentSentences(src));
  });
});
