/**
 * 位置模型 —— 整个系统的地基。
 *
 * 位置 = 句子序号 + 句内 UTF-16 偏移。句子在导入时由确定性算法统一断好并编号，
 * 之后无论换字号、换纸张、换设备、换渲染内核，句子序号都不变。
 * 所以划线永不漂移，进度能精确回到同一行。
 *
 * 句内偏移的定义：该句所有「正文文本节点」按文档顺序的 UTF-16 长度累加。
 * ruby 注音、脚注标记等非正文节点不计入 —— 否则同一句话在有注音和没注音的
 * 版本里偏移不等，划线会在两端错位。
 */

/** 文本中的一处位置。 */
export interface Point {
  /** 句子序号，全书从 0 连续编号。 */
  s: number;
  /** 句内 UTF-16 偏移。 */
  o: number;
}

/** 划线样式：三种底色 + 三种装饰线。 */
export type MarkStyle = 'yellow' | 'blue' | 'pink' | 'underline' | 'dotted' | 'wave';

export const MARK_STYLES: readonly MarkStyle[] = ['yellow', 'blue', 'pink', 'underline', 'dotted', 'wave'];

export const FILL_STYLES: readonly MarkStyle[] = ['yellow', 'blue', 'pink'];

export function isFillStyle(s: MarkStyle): boolean {
  return s === 'yellow' || s === 'blue' || s === 'pink';
}

/** 一条划线。 */
export interface Mark {
  id: string;
  start: Point;
  end: Point;
  style: MarkStyle;
  /** 想法正文。空串表示只有划线没有想法。 */
  note: string;
  createdAt: number;
  updatedAt: number;
}

/** 阅读进度锚点：位置 + 该位置相对视口顶部的像素偏移。 */
export interface Anchor {
  s: number;
  o: number;
  /** 位置所在行顶部相对视口顶部的像素值。换字号后靠它做精细对齐。 */
  dy: number;
}

export type Paper = 'plain' | 'paper' | 'reed' | 'lead' | 'night' | 'dark';

export const PAPERS: readonly Paper[] = ['plain', 'paper', 'reed', 'lead', 'night', 'dark'];

export type FontFamily = 'serif' | 'kai' | 'sans';

export const FONTS: readonly FontFamily[] = ['serif', 'kai', 'sans'];

export type Mode = 'paginated' | 'scrolled';

/** 阅读设置。全部可序列化，跨端共用同一份。 */
export interface Settings {
  paper: Paper;
  font: FontFamily;
  /** 正文字号，px。 */
  size: number;
  /** 行高倍数。 */
  lineHeight: number;
  /** 段间距，em。 */
  paraGap: number;
  /** 首行缩进，em。 */
  indent: number;
  justify: boolean;
  /** 每页栏数。 */
  cols: 1 | 2;
  mode: Mode;
  /** 页面左右内边距，px。分页模式下是列与页边的最小距离。 */
  padX: number;
  /** 页面上下内边距，px。 */
  padY: number;
  /** 单栏最大宽度，px。行太长读着累，超出就居中收窄。 */
  maxColW: number;
}

export const DEFAULT_SETTINGS: Settings = {
  paper: 'paper',
  font: 'serif',
  size: 20,
  lineHeight: 1.85,
  paraGap: 0.6,
  indent: 2,
  justify: true,
  cols: 1,
  mode: 'paginated',
  padX: 48,
  padY: 48,
  maxColW: 760,
};

/** 内容来源类型。M1 只用 text/html，其余为后续剪藏预留。 */
export type SourceKind = 'book' | 'article' | 'podcast' | 'video';

export interface Document_ {
  id: string;
  kind: SourceKind;
  title: string;
  /** 规范化后的 HTML 片段（已消毒，仅含语义标签）。 */
  html: string;
  /** 未来扩展：音频/视频地址、时长、逐句时间戳。 */
  media?: {
    url: string;
    durationMs?: number;
    /** 句子序号 → 起止时间戳，播客/视频跟读用。 */
    cues?: { s: number; startMs: number; endMs: number }[];
  };
}

/** 一个矩形，内容坐标系（相对滚动容器内容原点）。 */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 选区状态，供外壳层渲染工具条。 */
export interface SelectionState {
  has: boolean;
  text: string;
  start: Point | null;
  end: Point | null;
  /** 选区外接矩形，视口坐标系。 */
  rect: { x: number; y: number; w: number; h: number } | null;
}
