/**
 * 断句 —— 纯函数，不依赖 ICU、不依赖任何宿主环境。
 *
 * 必须保证同一段文本在浏览器、WKWebView、WebView2 里断出完全相同的结果，
 * 否则句子序号会在两端分歧，划线随之错位。所以这里只用最基础的字符扫描，
 * 不用正则的 Unicode 属性、不用 Intl.Segmenter。
 *
 * 规则：
 *   1. 括号/引号内部的句末标点不断句（他说：“好。”后面才断）
 *   2. 句末标点后面紧跟的收尾标点（”」』））归属前一句
 *   3. 连续的句末标点（？！……）不产生空句
 *   4. ASCII 句点要求后面是空白/收尾标点/结束，且不是小数、不是姓名缩写
 *   5. 句末标点后的空白并入前一句，保证全文被句子无缝覆盖、没有游离片段
 *   6. 超长无标点文本在软标点处兜底切分，避免单句几万个字
 */

export interface Span {
  /** 起始偏移（含）。 */
  start: number;
  /** 结束偏移（不含）。 */
  end: number;
}

const CJK_ENDERS = '。！？；…';
const ASCII_ENDERS = '.!?';
const OPENERS = '“‘「『（《〈【〔〖［｛';
const CLOSERS = '”’」』）》〉】〕〗］｝';
const SOFT_BREAKS = '，、；,;:';
const ASCII_OPENERS = '([{';
const ASCII_CLOSERS = ')]}';

/** 单句兜底上限。超过就在软标点或空白处切一刀。 */
const MAX_SENTENCE = 400;

const isSpace = (c: string): boolean => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '　' || c === '\f' || c === '\v';
const isDigit = (c: string): boolean => c >= '0' && c <= '9';
const isAsciiLetter = (c: string): boolean => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
const isUpper = (c: string): boolean => c >= 'A' && c <= 'Z';
const isCJK = (c: string): boolean => c.charCodeAt(0) >= 0x2e80;

const isOpener = (c: string): boolean => OPENERS.includes(c) || ASCII_OPENERS.includes(c);
const isCloser = (c: string): boolean => CLOSERS.includes(c) || ASCII_CLOSERS.includes(c);
const isEnder = (c: string): boolean => CJK_ENDERS.includes(c) || ASCII_ENDERS.includes(c);

/**
 * 判断一个 ASCII 句点是不是真的句末。
 * 排除：小数（3.14）、域名与路径（example.com/a.b）、姓名缩写（J. K. Rowling）。
 */
function asciiEndsSentence(text: string, i: number): boolean {
  const c = text[i] as string;
  if (c !== '.') return true;
  const prev = i > 0 ? (text[i - 1] as string) : '';
  const next = i + 1 < text.length ? (text[i + 1] as string) : '';
  // 3.14
  if (isDigit(prev) && isDigit(next)) return false;
  // example.com / a.b — 后面紧跟字母或数字
  if (next !== '' && !isSpace(next) && !isCloser(next) && !isOpener(next)) return false;
  // J. K. Rowling — 单个大写字母 + 句点，且前面是空白或开头
  if (isUpper(prev) && (i < 2 || isSpace(text[i - 2] as string))) return false;
  return true;
}

/**
 * 把一段文本切成句子区间。区间首尾相接、无缝覆盖全文。
 */
export function segmentSentences(text: string): Span[] {
  const out: Span[] = [];
  const n = text.length;
  if (n === 0) return out;

  let depth = 0;
  let start = 0;
  let i = 0;

  const emit = (end: number): void => {
    if (end > start) out.push({ start, end });
    start = end;
  };

  while (i < n) {
    const c = text[i] as string;

    if (isOpener(c)) {
      depth++;
      i++;
      continue;
    }
    if (isCloser(c)) {
      if (depth > 0) depth--;
      i++;
      continue;
    }

    if (isEnder(c)) {
      if (!asciiEndsSentence(text, i)) {
        i++;
        continue;
      }
      // 吞掉后续的句末标点与收尾标点
      let j = i + 1;
      let d = depth;
      while (j < n) {
        const cj = text[j] as string;
        if (isEnder(cj)) {
          j++;
          continue;
        }
        if (isCloser(cj)) {
          if (d > 0) d--;
          j++;
          continue;
        }
        break;
      }
      if (d === 0) {
        // 句末空白并入本句，保证无缝覆盖
        while (j < n && isSpace(text[j] as string)) j++;
        emit(j);
        depth = 0;
        i = j;
        continue;
      }
      depth = d;
      i = j;
      continue;
    }

    // 超长兜底：在软标点或空白处切
    if (i - start >= MAX_SENTENCE && (SOFT_BREAKS.includes(c) || isSpace(c) || isCJK(c))) {
      let j = i + 1;
      while (j < n && (SOFT_BREAKS.includes(text[j] as string) || isSpace(text[j] as string))) j++;
      emit(j);
      i = j;
      continue;
    }

    i++;
  }

  emit(n);
  return out;
}

/** 句子的纯文本（用于搜索、导出、朗读）。 */
export function spanText(text: string, span: Span): string {
  return text.slice(span.start, span.end);
}

/** 判断字符是否属于「需要跳过」的非正文（供调用方参考）。 */
export function isAsciiWordChar(c: string): boolean {
  return isAsciiLetter(c) || isDigit(c) || c === '_' || c === "'" || c === '-';
}
