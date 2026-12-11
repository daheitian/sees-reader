/**
 * 书页内核入口。
 *
 * 零平台依赖：只跟一个 Bridge 说话，不碰任何宿主 API。
 * 网页版直接跑在浏览器里；将来 iOS / macOS 塞进 WKWebView，Windows 塞进 WebView2，
 * 内核一行不用改。
 */

import {
  DEFAULT_SETTINGS,
  type Anchor,
  type Mark,
  type MarkStyle,
  type Point,
  type SelectionState,
  type Settings,
} from './types.js';
import { buildIndex, wrapSentences, type SentenceIndex } from './segment.js';
import { applyCompression, clearCompression } from './compress.js';
import * as layout from './layout.js';
import * as marksLayer from './marks.js';
import { comparePoints, pointOf, rangeOf, rectOfPoint, sentenceText } from './position.js';
import { createBridge, type Bridge, type HostMessage, type ReaderMessage } from './bridge.js';
import { search, type SearchHit } from './search.js';

export * from './types.js';
export * from './sentence.js';
export * from './segment.js';
export * from './position.js';
export * from './bridge.js';
export * from './search.js';
export { lineBoxes, hasHighlightApi, markAt, markRect } from './marks.js';
export { segmentSentences as segment } from './sentence.js';

/** 允许出现在正文里的标签白名单。剪藏进来的内容先过这一关。 */
const ALLOWED_TAGS = new Set([
  'P', 'DIV', 'SPAN', 'BR', 'HR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'EM', 'I', 'B', 'STRONG', 'U', 'S', 'DEL', 'INS', 'MARK', 'SMALL', 'SUB', 'SUP',
  'BLOCKQUOTE', 'Q', 'CITE', 'ABBR', 'TIME', 'CODE', 'PRE', 'KBD', 'SAMP', 'VAR',
  'UL', 'OL', 'LI', 'DL', 'DT', 'DD',
  'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD', 'CAPTION',
  'FIGURE', 'FIGCAPTION', 'IMG', 'SVG', 'PICTURE', 'SOURCE',
  'A', 'RUBY', 'RB', 'RT', 'RP', 'RTC',
  'SECTION', 'ARTICLE', 'ASIDE', 'HEADER', 'FOOTER', 'MAIN', 'NAV',
  'DETAILS', 'SUMMARY', 'ADDRESS', 'B', 'BDI', 'BDO', 'WBR',
]);

const ALLOWED_ATTRS = new Set(['href', 'src', 'alt', 'title', 'colspan', 'rowspan', 'lang', 'dir', 'datetime', 'cite', 'start', 'reversed', 'width', 'height', 'viewBox', 'd', 'fill', 'stroke', 'xmlns', 'role', 'aria-label']);

function sanitize(root: Element): void {
  const all = root.querySelectorAll('*');
  for (let i = all.length - 1; i >= 0; i--) {
    const el = all[i] as Element;
    if (!ALLOWED_TAGS.has(el.tagName)) {
      // 保留其文字内容，丢掉标签本身
      const parent = el.parentNode;
      if (parent) {
        while (el.firstChild) parent.insertBefore(el.firstChild, el);
        parent.removeChild(el);
      }
      continue;
    }
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || !ALLOWED_ATTRS.has(attr.name)) {
        el.removeAttribute(attr.name);
        continue;
      }
      if ((name === 'href' || name === 'src') && /^\s*javascript:/i.test(attr.value)) {
        el.removeAttribute(attr.name);
      }
    }
  }
}

export interface ReaderOptions {
  /** 宿主提供的桥接。省略时用本地回调。 */
  bridge?: Bridge;
  /** 本地回调（网页版用）。 */
  onMessage?: (msg: ReaderMessage) => void;
  onHostMessage?: (handler: (msg: HostMessage) => void) => void;
}

export class Reader {
  private doc: Document;
  private bridge: Bridge;
  private index: SentenceIndex = { count: 0, fragments: [] };
  private settings: Settings = { ...DEFAULT_SETTINGS };
  private marks: Mark[] = [];
  private content: HTMLElement;
  private ready = false;
  private progressTimer = 0;
  private disposed = false;

  constructor(opts: ReaderOptions = {}) {
    this.doc = document;
    this.content = this.doc.createElement('yy-content');
    this.doc.body.appendChild(this.content);
    this.bridge =
      opts.bridge ??
      createBridge({
        post: (m) => opts.onMessage?.(m),
        on: (h) => opts.onHostMessage?.(h),
      });

    layout.initLayout(this.doc, this.content);
    marksLayer.initMarks(this.doc);
    marksLayer.ensureStyles();
    this.bindEvents();
  }

  // ── 内容 ────────────────────────────────────────────────────────

  /** 载入正文 HTML。会被消毒、切句、建索引。 */
  load(html: string): number {
    this.content.innerHTML = html;
    sanitize(this.content);
    const count = wrapSentences(this.content);
    this.index = buildIndex(this.content);
    this.ready = true;
    this.applySettings(this.settings, true);
    return count;
  }

  get sentenceCount(): number {
    return this.index.count;
  }

  sentence(s: number): string {
    return sentenceText(this.index, s);
  }

  // ── 设置 ────────────────────────────────────────────────────────

  /**
   * 应用设置。字号、纸张、栏数变化后，句子序号不变，
   * 所以靠锚点能精确回到同一行，划线也不会漂移。
   */
  applySettings(next: Settings, first = false): void {
    const prev = this.settings;
    this.settings = { ...next };
    const html = this.doc.documentElement;

    const anchor = first ? null : layout.captureAnchor(this.index);

    html.setAttribute('data-yy-paper', this.settings.paper);
    html.setAttribute('data-yy-font', this.settings.font);
    html.setAttribute('data-yy-mode', this.settings.mode);
    html.style.setProperty('--yy-size', `${this.settings.size}px`);
    html.style.setProperty('--yy-lh', String(this.settings.lineHeight));
    html.style.setProperty('--yy-para-gap', `${this.settings.paraGap}em`);
    html.style.setProperty('--yy-indent', `${this.settings.indent}em`);
    html.style.setProperty('--yy-align', this.settings.justify ? 'justify' : 'start');

    // 字体族变了才需要重量字形 —— 挤压量是按实际渲染字体算的
    if (first || prev.font !== this.settings.font || prev.size !== this.settings.size) {
      const cs = getComputedStyle(this.content);
      applyCompression(this.content, cs.fontFamily);
    }

    layout.measure(this.settings);
    if (anchor) layout.restoreAnchor(this.index, anchor);
    marksLayer.redraw(this.index);

    if (!first) this.emit({ type: 'settingsChanged', settings: this.settings });
  }

  getSettings(): Settings {
    return { ...this.settings };
  }

  // ── 划线 ────────────────────────────────────────────────────────

  setMarks(list: Mark[]): void {
    this.marks = list.slice();
    marksLayer.setMarks(this.marks);
    marksLayer.redraw(this.index);
  }

  getMarks(): Mark[] {
    return this.marks.slice();
  }

  /** 用当前选区建一条划线。没有选区时返回 null。 */
  addMarkFromSelection(style: MarkStyle, note = ''): Mark | null {
    const sel = this.readSelection();
    if (!sel.start || !sel.end) return null;
    const now = Date.now();
    const mark: Mark = {
      id: `m_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      start: sel.start,
      end: sel.end,
      style,
      note,
      createdAt: now,
      updatedAt: now,
    };
    this.marks.push(mark);
    marksLayer.setMarks(this.marks);
    marksLayer.redraw(this.index);
    this.clearSelection();
    this.emit({ type: 'marksChanged', marks: this.marks.slice() });
    return mark;
  }

  /** 直接按坐标建划线（脚本、导入、测试用）。 */
  addMark(start: Point, end: Point, style: MarkStyle, note = ''): Mark {
    const now = Date.now();
    const mark: Mark = { id: `m_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`, start, end, style, note, createdAt: now, updatedAt: now };
    this.marks.push(mark);
    marksLayer.setMarks(this.marks);
    marksLayer.redraw(this.index);
    this.emit({ type: 'marksChanged', marks: this.marks.slice() });
    return mark;
  }

  updateMark(id: string, patch: Partial<Pick<Mark, 'style' | 'note'>>): Mark | null {
    const m = this.marks.find((k) => k.id === id);
    if (!m) return null;
    if (patch.style !== undefined) m.style = patch.style;
    if (patch.note !== undefined) m.note = patch.note;
    m.updatedAt = Date.now();
    marksLayer.setMarks(this.marks);
    marksLayer.redraw(this.index);
    this.emit({ type: 'marksChanged', marks: this.marks.slice() });
    return m;
  }

  removeMark(id: string): boolean {
    const i = this.marks.findIndex((k) => k.id === id);
    if (i < 0) return false;
    this.marks.splice(i, 1);
    if (this.activeId === id) this.setActive(null);
    marksLayer.setMarks(this.marks);
    marksLayer.redraw(this.index);
    this.emit({ type: 'marksChanged', marks: this.marks.slice() });
    return true;
  }

  setActive(id: string | null): void {
    this.activeId = id;
    marksLayer.setActive(id);
    marksLayer.redraw(this.index);
  }

  private activeId: string | null = null;

  /** 跳到某条划线。 */
  gotoMark(id: string): void {
    const m = this.marks.find((k) => k.id === id);
    if (!m) return;
    layout.scrollToSentence(this.index, m.start.s);
    this.setActive(id);
  }

  /** 把当前选区扩到整句。 */
  expandSelectionToSentence(): void {
    const sel = this.doc.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const cur = this.readSelection();
    if (!cur.start || !cur.end) return;
    const { start, end } = marksLayer.expandToSentence(this.index, cur.start, cur.end);
    const r = rangeOf(this.index, start, end);
    if (!r) return;
    sel.removeAllRanges();
    sel.addRange(r);
    this.emitSelection();
  }

  // ── 选区 ────────────────────────────────────────────────────────

  private readSelection(): SelectionState {
    const sel = this.doc.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      return { has: false, text: '', start: null, end: null, rect: null };
    }
    const r = sel.getRangeAt(0);
    if (!this.content.contains(r.commonAncestorContainer)) {
      return { has: false, text: '', start: null, end: null, rect: null };
    }
    const start = pointOf(this.index, this.content, r.startContainer, r.startOffset, true);
    const end = pointOf(this.index, this.content, r.endContainer, r.endOffset, false);
    if (!start || !end || comparePoints(start, end) >= 0) {
      return { has: false, text: '', start: null, end: null, rect: null };
    }
    const b = r.getBoundingClientRect();
    return {
      has: true,
      text: r.toString(),
      start,
      end,
      rect: { x: b.left, y: b.top, w: b.width, h: b.height },
    };
  }

  private emitSelection(): void {
    const s = this.readSelection();
    this.emit({ type: 'selection', has: s.has, text: s.text, start: s.start, end: s.end, rect: s.rect });
  }

  clearSelection(): void {
    const sel = this.doc.getSelection();
    sel?.removeAllRanges();
    marksLayer.setSelectionRange(null);
    marksLayer.redraw(this.index);
    this.emitSelection();
  }

  // ── 翻页 ────────────────────────────────────────────────────────

  next(): boolean {
    return layout.nextPage(true);
  }

  prev(): boolean {
    return layout.prevPage(true);
  }

  gotoPage(p: number, animated = true): number {
    return layout.scrollToPage(p, animated);
  }

  get currentPage(): number {
    return layout.currentPage();
  }

  get pageCount(): number {
    return layout.state.pageCount;
  }

  /** 重新测量（窗口尺寸变化后调用）。 */
  relayout(): void {
    const anchor = layout.captureAnchor(this.index);
    layout.measure(this.settings);
    layout.restoreAnchor(this.index, anchor);
    marksLayer.redraw(this.index);
  }

  // ── 进度 ────────────────────────────────────────────────────────

  captureProgress(): Anchor | null {
    return layout.captureAnchor(this.index);
  }

  restoreProgress(a: Anchor | null): void {
    layout.restoreAnchor(this.index, a);
  }

  private scheduleProgress(): void {
    if (!this.ready) return;
    clearTimeout(this.progressTimer);
    this.progressTimer = window.setTimeout(() => {
      const a = layout.captureAnchor(this.index);
      if (!a) return;
      this.emit({ type: 'progress', anchor: a });
    }, 180);
  }

  // ── 事件 ────────────────────────────────────────────────────────

  private emit(msg: ReaderMessage): void {
    if (this.disposed) return;
    this.bridge.post(msg);
  }

  private onSelectionChange = (): void => {
    this.emitSelection();
    this.scheduleProgress();
  };

  private onScroll = (): void => {
    this.scheduleProgress();
  };

  private onResize = (): void => {
    this.relayout();
  };

  private onKeyDown = (ev: KeyboardEvent): void => {
    if (this.settings.mode !== 'paginated') return;
    const t = ev.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    switch (ev.key) {
      case 'ArrowRight':
      case 'PageDown':
      case ' ':
        if (this.next()) ev.preventDefault();
        break;
      case 'ArrowLeft':
      case 'PageUp':
        if (this.prev()) ev.preventDefault();
        break;
      case 'Home':
        this.gotoPage(0);
        ev.preventDefault();
        break;
      case 'End':
        this.gotoPage(this.pageCount - 1);
        ev.preventDefault();
        break;
      default:
        break;
    }
  };

  private swipe: { x: number; y: number; id: number } | null = null;

  private onPointerDown = (ev: PointerEvent): void => {
    if (this.settings.mode !== 'paginated') return;
    if (ev.pointerType !== 'touch') return;
    this.swipe = { x: ev.clientX, y: ev.clientY, id: ev.pointerId };
  };

  private onPointerUp = (ev: PointerEvent): void => {
    const s = this.swipe;
    this.swipe = null;
    if (!s || s.id !== ev.pointerId) return;
    if (this.settings.mode !== 'paginated') return;
    const dx = ev.clientX - s.x;
    const dy = ev.clientY - s.y;
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    if (dx < 0) this.next();
    else this.prev();
  };

  private onClick = (ev: MouseEvent): void => {
    const sel = this.doc.getSelection();
    if (sel && !sel.isCollapsed) return;
    const id = marksLayer.markAt(this.index, ev.clientX, ev.clientY);
    if (id) {
      this.setActive(id);
      const r = marksLayer.markRect(this.index, id);
      this.emit({ type: 'markTapped', id, rect: r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null });
      return;
    }
    if (this.activeId) this.setActive(null);
    // 分页模式下点左右两侧翻页
    if (this.settings.mode === 'paginated') {
      const w = this.doc.documentElement.clientWidth;
      if (ev.clientX < w * 0.28) this.prev();
      else if (ev.clientX > w * 0.72) this.next();
    }
  };

  private bindEvents(): void {
    this.doc.addEventListener('selectionchange', this.onSelectionChange);
    this.doc.addEventListener('scroll', this.onScroll, { passive: true });
    this.doc.defaultView?.addEventListener('resize', this.onResize);
    this.doc.addEventListener('keydown', this.onKeyDown);
    this.doc.addEventListener('pointerdown', this.onPointerDown, { passive: true });
    this.doc.addEventListener('pointerup', this.onPointerUp, { passive: true });
    this.doc.addEventListener('click', this.onClick);
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.progressTimer);
    this.doc.removeEventListener('selectionchange', this.onSelectionChange);
    this.doc.removeEventListener('scroll', this.onScroll);
    this.doc.defaultView?.removeEventListener('resize', this.onResize);
    this.doc.removeEventListener('keydown', this.onKeyDown);
    this.doc.removeEventListener('pointerdown', this.onPointerDown);
    this.doc.removeEventListener('pointerup', this.onPointerUp);
    this.doc.removeEventListener('click', this.onClick);
    clearCompression(this.content);
  }

  // ── 桥接入口 ────────────────────────────────────────────────────

  /** 让外壳把消息喂进来。 */
  handle(msg: HostMessage): void {
    switch (msg.type) {
      case 'init':
        this.load(msg.html);
        this.setMarks(msg.marks);
        this.applySettings(msg.settings, true);
        this.restoreProgress(msg.progress);
        this.emit({ type: 'ready' });
        break;
      case 'setMarks':
        this.setMarks(msg.marks);
        break;
      case 'setSettings':
        this.applySettings(msg.settings);
        break;
      case 'setProgress':
        this.restoreProgress(msg.progress);
        break;
      case 'ping':
        this.emit({ type: 'ready' });
        break;
      default:
        break;
    }
  }

  /** 划线覆盖的文字（导出、测试用）。 */
  markText(m: Mark): string {
    const r = rangeOf(this.index, m.start, m.end);
    return r ? r.toString() : '';
  }

  /** 某位置的视口矩形（测试用）。 */
  pointRect(p: Point): DOMRect | null {
    return rectOfPoint(this.index, p);
  }

  /** 某条划线的视口外接矩形。 */
  markRect(id: string): DOMRect | null {
    return marksLayer.markRect(this.index, id);
  }

  /** 某句话落在第几页（分页模式）。 */
  pageOfSentence(s: number): number {
    return layout.pageOfSentence(this.index, s);
  }

  // ── 搜索 ────────────────────────────────────────────────────────

  /** 全文搜索，命中位置与划线共用坐标系。 */
  find(query: string, limit = 300): SearchHit[] {
    return search(this.index, query, limit);
  }

  /** 设置搜索命中高亮。传空数组清掉。 */
  showSearchHits(hits: SearchHit[]): void {
    marksLayer.setSearchHits(this.index, hits);
  }

  /** 跳到某句（搜索结果、导航返回用）。 */
  goToSentence(s: number): void {
    layout.scrollToSentence(this.index, Math.max(0, Math.min(this.index.count - 1, s)));
  }
}
