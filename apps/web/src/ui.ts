/**
 * 外壳 UI：图标栏、设置面板、笔记面板、划线工具条、想法弹窗。
 * 全部挂在 <yy-ui> 上，不进 <yy-content>，所以永远不参与排版。
 */

import {
  FONTS,
  MARK_STYLES,
  PAPERS,
  type Mark,
  type MarkStyle,
  type Paper,
  type Reader,
  type Settings,
} from '@sees/reader';

const PAPER_LABEL: Record<Paper, string> = {
  plain: '素白',
  paper: '纸本',
  reed: '芦苇',
  lead: '铅纸',
  night: '纸本·夜',
  dark: '暗黑',
};

const FONT_LABEL = { serif: '宋体', kai: '楷体', sans: '黑体' } as const;

const STYLE_LABEL: Record<MarkStyle, string> = {
  yellow: '黄',
  blue: '蓝',
  pink: '粉',
  underline: '下划线',
  dotted: '点线',
  wave: '波浪',
};

const STYLE_SWATCH: Record<MarkStyle, string> = {
  yellow: 'rgba(245,190,70,.75)',
  blue: 'rgba(110,165,225,.75)',
  pink: 'rgba(230,130,160,.75)',
  underline: 'linear-gradient(transparent 62%, currentColor 62%, currentColor 70%, transparent 70%)',
  dotted: 'radial-gradient(circle, currentColor 1.2px, transparent 1.4px) 0 70% / 5px 5px',
  wave: 'repeating-linear-gradient(90deg, currentColor 0 3px, transparent 3px 6px)',
};

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string>,
  ...kids: (Node | string)[]
): HTMLElementTagNameMap[K];
function h(tag: string, attrs?: Record<string, string>, ...kids: (Node | string)[]): HTMLElement;
function h(tag: string, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElement {
  const el = document.createElement(tag);
  for (const k of Object.keys(attrs)) el.setAttribute(k, attrs[k] as string);
  for (const kid of kids) el.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
  return el;
}

export interface UIOptions {
  reader: Reader;
  /** 书名，复制引用时署名。 */
  title: string;
  getSettings: () => Settings;
  onSettings: (s: Settings) => void;
  getMarks: () => Mark[];
  onMarks: () => void;
  onExport: () => void;
}

export interface UI {
  root: HTMLElement;
  showSelection(rect: { x: number; y: number; w: number; h: number } | null, text: string): void;
  setFolio(text: string): void;
  refreshNotes(): void;
  openNote(id: string): void;
  /** 搜索面板当前是否打开。 */
  searchOpen(): boolean;
  /** 关闭搜索面板并清掉高亮。 */
  closeSearch(): void;
  /** 显示"返回上一处"条；label 形如「返回 47」。传 null 隐藏。 */
  setBack(label: string | null, onBack: () => void): void;
}

export function createUI(opts: UIOptions): UI {
  const { reader } = opts;
  const root = h('yy-ui') as unknown as HTMLElement;
  document.documentElement.appendChild(root);

  // ── 图标栏 ──────────────────────────────────────────────────
  const btnSettings = h('button', { type: 'button', 'data-act': 'settings', title: '排版与纸张' }, 'Aa');
  const btnSearch = h('button', { type: 'button', 'data-act': 'search', title: '搜索全文' }, '搜');
  const btnNotes = h('button', { type: 'button', 'data-act': 'notes', title: '划线与想法' }, '记');
  const btnExport = h('button', { type: 'button', 'data-act': 'export', title: '导出 Markdown' }, '导');
  const rail = h('div', { class: 'rail' }, btnSettings, btnSearch, btnNotes, btnExport);

  // ── 设置面板 ────────────────────────────────────────────────
  const pSettings = h('section', { class: 'panel', hidden: '' });
  pSettings.appendChild(h('header', {}, h('span', {}, '排版与纸张'), h('button', { type: 'button', 'data-close': '' }, '收起')));

  const sBody = h('div', { class: 'body' });
  pSettings.appendChild(sBody);

  function chipGroup<T extends string | number | boolean>(
    label: string,
    values: readonly T[],
    nameOf: (v: T) => string,
    current: () => T,
    apply: (v: T) => void,
    swatchStyle?: (v: T) => string,
  ): HTMLElement {
    const row = h('div', { class: 'row' }, h('label', {}, label));
    const chips = h('div', { class: 'chips' });
    for (const v of values) {
      const b = h('button', { type: 'button', class: swatchStyle ? 'chip swatch' : 'chip', 'aria-pressed': String(current() === v) });
      if (swatchStyle) {
        b.setAttribute('title', nameOf(v));
        b.setAttribute('data-v', String(v));
        b.style.background = swatchStyle(v);
      } else {
        b.appendChild(document.createTextNode(nameOf(v)));
      }
      b.addEventListener('click', () => {
        apply(v);
        for (const other of Array.from(chips.children)) {
          other.setAttribute('aria-pressed', String(other === b));
        }
      });
      chips.appendChild(b);
    }
    row.appendChild(chips);
    return row;
  }

  function slider(label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, fmt: (v: number) => string): HTMLElement {
    const val = h('span', { class: 'value' }, fmt(get()));
    const input = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(get()) });
    input.addEventListener('input', () => {
      const v = Number(input.value);
      val.textContent = fmt(v);
      set(v);
    });
    const lab = h('label', {}, label);
    lab.appendChild(val);
    return h('div', { class: 'row' }, lab, input);
  }

  function patch(next: Partial<Settings>): void {
    opts.onSettings({ ...opts.getSettings(), ...next });
  }

  const PAPER_SWATCH: Record<Paper, string> = {
    plain: '#ffffff',
    paper: '#f8f5f0',
    reed: '#efe9dc',
    lead: '#e6e6e3',
    night: '#1a1613',
    dark: '#0e0e0f',
  };

  sBody.appendChild(
    chipGroup(
      '纸张',
      PAPERS,
      (v) => PAPER_LABEL[v],
      () => opts.getSettings().paper,
      (v) => patch({ paper: v }),
      (v) => PAPER_SWATCH[v],
    ),
  );
  sBody.appendChild(
    chipGroup(
      '字体',
      FONTS,
      (v) => FONT_LABEL[v],
      () => opts.getSettings().font,
      (v) => patch({ font: v }),
    ),
  );
  sBody.appendChild(
    slider('字号', 14, 32, 1, () => opts.getSettings().size, (v) => patch({ size: v }), (v) => `${v}px`),
  );
  sBody.appendChild(
    slider('行高', 1.4, 2.4, 0.05, () => opts.getSettings().lineHeight, (v) => patch({ lineHeight: v }), (v) => v.toFixed(2)),
  );
  sBody.appendChild(
    slider('段距', 0, 2, 0.1, () => opts.getSettings().paraGap, (v) => patch({ paraGap: v }), (v) => `${v.toFixed(1)}em`),
  );
  sBody.appendChild(
    chipGroup(
      '翻页',
      ['paginated', 'scrolled'] as const,
      (v) => (v === 'paginated' ? '分页' : '滚动'),
      () => opts.getSettings().mode,
      (v) => patch({ mode: v }),
    ),
  );
  sBody.appendChild(
    chipGroup(
      '栏数',
      [1, 2] as const,
      (v) => (v === 1 ? '单栏' : '双栏'),
      () => opts.getSettings().cols,
      (v) => patch({ cols: v }),
    ),
  );
  sBody.appendChild(
    chipGroup(
      '对齐',
      [true, false] as const,
      (v) => (v ? '两端对齐' : '左对齐'),
      () => opts.getSettings().justify,
      (v) => patch({ justify: v }),
    ),
  );

  // ── 笔记面板 ────────────────────────────────────────────────
  const pNotes = h('section', { class: 'panel', hidden: '' });
  const notesHead = h('header', {}, h('span', {}, '划线与想法'), h('button', { type: 'button', 'data-close': '' }, '收起'));
  pNotes.appendChild(notesHead);
  const nBody = h('div', { class: 'body' });
  pNotes.appendChild(nBody);

  // ── 搜索面板 ────────────────────────────────────────────────
  const pSearch = h('section', { class: 'panel', hidden: '' });
  pSearch.appendChild(h('header', {}, h('span', {}, '搜索全文'), h('button', { type: 'button', 'data-close': '' }, '收起')));
  const searchBody = h('div', { class: 'body' });
  const searchField = h('input', { type: 'search', class: 'search-field', placeholder: '输入词句，回车跳到第一处' });
  const searchMeta = h('div', { class: 'search-meta' });
  const searchList = h('div', { class: 'search-list' });
  searchBody.appendChild(searchField);
  searchBody.appendChild(searchMeta);
  searchBody.appendChild(searchList);
  pSearch.appendChild(searchBody);

  // ── 导航返回条 ──────────────────────────────────────────────
  const backBar = h('button', { type: 'button', class: 'back-bar', hidden: '' });

  // ── 工具条 ──────────────────────────────────────────────────
  const toolbar = h('div', { class: 'toolbar', hidden: '' });
  for (const st of MARK_STYLES) {
    const b = h('button', { type: 'button', class: 'chip swatch', title: STYLE_LABEL[st], 'data-style': st });
    b.style.background = STYLE_SWATCH[st];
    b.style.color = 'var(--ui-fg)';
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => {
      reader.addMarkFromSelection(st);
      toolbar.hidden = true;
    });
    toolbar.appendChild(b);
  }
  toolbar.appendChild(h('span', { class: 'sep' }));
  const bNote = h('button', { type: 'button', class: 'text' }, '想法');
  const bExpand = h('button', { type: 'button', class: 'text' }, '整句');
  const bCopy = h('button', { type: 'button', class: 'text' }, '复制');
  const bCite = h('button', { type: 'button', class: 'text' }, '引用');
  toolbar.appendChild(bNote);
  toolbar.appendChild(bExpand);
  toolbar.appendChild(bCopy);
  toolbar.appendChild(bCite);

  // ── 想法弹窗 ────────────────────────────────────────────────
  const modal = h('div', { class: 'modal', hidden: '' });
  const sheet = h('div', { class: 'sheet' });
  const mQuote = h('div', { class: 'quote' });
  const mText = h('textarea', { placeholder: '写点什么…' });
  const mSave = h('button', { type: 'button', class: 'btn primary' }, '保存');
  const mCancel = h('button', { type: 'button', class: 'btn' }, '取消');
  sheet.appendChild(mQuote);
  sheet.appendChild(mText);
  sheet.appendChild(h('div', { class: 'foot' }, mCancel, mSave));
  modal.appendChild(sheet);

  const folio = h('div', { class: 'folio' });

  root.appendChild(rail);
  root.appendChild(pSettings);
  root.appendChild(pNotes);
  root.appendChild(pSearch);
  root.appendChild(backBar);
  root.appendChild(toolbar);
  root.appendChild(modal);
  root.appendChild(folio);

  // ── 交互 ────────────────────────────────────────────────────
  let editing: string | null = null;

  const PANELS: Array<{ el: HTMLElement; btn: HTMLElement }> = [
    { el: pSettings, btn: btnSettings },
    { el: pNotes, btn: btnNotes },
    { el: pSearch, btn: btnSearch },
  ];

  function closeAllPanels(): void {
    for (const p of PANELS) {
      p.el.hidden = true;
      p.btn.setAttribute('aria-pressed', 'false');
    }
  }

  function togglePanel(target: { el: HTMLElement; btn: HTMLElement }): void {
    const willOpen = target.el.hidden;
    closeAllPanels();
    if (willOpen) {
      target.el.hidden = false;
      target.btn.setAttribute('aria-pressed', 'true');
    }
  }

  btnSettings.addEventListener('click', () => togglePanel(PANELS[0]!));
  btnNotes.addEventListener('click', () => {
    refreshNotes();
    togglePanel(PANELS[1]!);
  });
  btnSearch.addEventListener('click', () => {
    togglePanel(PANELS[2]!);
    if (!pSearch.hidden) searchFieldFocus();
  });
  btnExport.addEventListener('click', () => opts.onExport());

  for (const b of Array.from(root.querySelectorAll('[data-close]'))) {
    b.addEventListener('click', closeAllPanels);
  }

  bExpand.addEventListener('click', () => reader.expandSelectionToSentence());
  bCopy.addEventListener('click', () => {
    const sel = document.getSelection();
    if (sel && !sel.isCollapsed) void navigator.clipboard?.writeText(sel.toString());
    reader.clearSelection();
    toolbar.hidden = true;
  });

  bCite.addEventListener('click', () => {
    const sel = document.getSelection();
    const quote = sel && !sel.isCollapsed ? sel.toString().trim() : '';
    if (quote) {
      const s = reader.find(quote, 1)[0]?.s ?? -1;
      const loc = s >= 0 ? `，第 ${s + 1} 句` : '';
      void navigator.clipboard?.writeText(`「${quote}」—— ${opts.title}${loc}`);
    }
    reader.clearSelection();
    toolbar.hidden = true;
  });

  // ── 搜索交互 ────────────────────────────────────────────────
  let searchTimer = 0;
  let hits: ReturnType<Reader['find']> = [];
  let currentHit = -1;

  function searchFieldFocus(): void {
    searchField.focus();
    searchField.select();
  }

  function paintHits(): void {
    searchList.textContent = '';
    if (hits.length === 0) return;
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i]!;
      const line = h('div', { class: 'hit', 'data-i': String(i) });
      line.appendChild(h('div', { class: 'hit-ctx' }, `…${hit.before}`));
      const body = h('div', { class: 'hit-body' }, h('span', { class: 'hit-mark' }, hit.text));
      line.appendChild(body);
      line.appendChild(h('div', { class: 'hit-ctx' }, `${hit.after}…`));
      line.appendChild(h('div', { class: 'hit-loc' }, `第 ${hit.s + 1} 句 · 第 ${reader.pageOfSentence(hit.s) + 1} 页`));
      line.addEventListener('click', () => jumpToHit(i));
      searchList.appendChild(line);
    }
  }

  function jumpToHit(i: number): void {
    if (i < 0 || i >= hits.length) return;
    currentHit = i;
    const hit = hits[i]!;
    rememberBack();
    reader.goToSentence(hit.start.s);
    for (const el of Array.from(searchList.children)) el.classList.remove('on');
    searchList.children[i]?.classList.add('on');
  }

  function runSearch(): void {
    const q = searchField.value.trim();
    if (!q) {
      hits = [];
      currentHit = -1;
      searchMeta.textContent = '';
      searchList.textContent = '';
      reader.showSearchHits([]);
      return;
    }
    hits = reader.find(q, 200);
    currentHit = -1;
    reader.showSearchHits(hits);
    searchMeta.textContent = hits.length ? `找到 ${hits.length} 处` : '没有找到';
    paintHits();
    if (hits.length) jumpToHit(0);
  }

  searchField.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(runSearch, 180);
  });
  searchField.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) jumpToHit((currentHit - 1 + hits.length) % hits.length || 0);
      else jumpToHit((currentHit + 1) % hits.length || 0);
    }
    if (e.key === 'Escape') closeSearch();
  });

  function closeSearch(): void {
    closeAllPanels();
    reader.showSearchHits([]);
  }

  // ── 导航返回 ────────────────────────────────────────────────
  let backTo: (() => void) | null = null;

  function rememberBack(): void {
    const anchor = reader.captureProgress();
    const s = anchor?.s ?? 0;
    backTo = () => reader.restoreProgress(anchor);
    setBack(`返回第 ${s + 1} 句`);
  }

  function setBack(label: string | null, onBack?: () => void): void {
    if (label === null) {
      backBar.hidden = true;
      backTo = null;
      return;
    }
    if (onBack) backTo = onBack;
    backBar.hidden = false;
    backBar.textContent = `↩ ${label}`;
  }

  backBar.addEventListener('click', () => {
    const fn = backTo;
    setBack(null);
    fn?.();
  });

  bNote.addEventListener('click', () => {
    const m = reader.addMarkFromSelection('yellow', '');
    toolbar.hidden = true;
    if (m) openNote(m.id);
  });

  function openNote(id: string): void {
    const m = opts.getMarks().find((k) => k.id === id);
    if (!m) return;
    editing = id;
    mQuote.textContent = reader.markText(m);
    mText.value = m.note;
    modal.hidden = false;
    mText.focus();
  }

  mCancel.addEventListener('click', () => {
    modal.hidden = true;
    editing = null;
  });
  mSave.addEventListener('click', () => {
    if (editing) {
      reader.updateMark(editing, { note: mText.value.trim() });
      opts.onMarks();
      refreshNotes();
    }
    modal.hidden = true;
    editing = null;
  });
  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      modal.hidden = true;
      editing = null;
    }
  });

  function refreshNotes(): void {
    nBody.textContent = '';
    const marks = opts.getMarks();
    const count = rail.querySelector('.count');
    if (count) count.remove();
    if (marks.length) {
      const badge = h('span', { class: 'count' }, String(marks.length));
      btnNotes.style.position = 'relative';
      btnNotes.appendChild(badge);
    }
    if (marks.length === 0) {
      nBody.appendChild(h('div', { class: 'empty' }, '还没有划线。', h('br'), '选中一段文字，工具条会浮出来。'));
      return;
    }
    const sorted = marks.slice().sort((a, b) => a.start.s - b.start.s || a.start.o - b.start.o);
    for (const m of sorted) {
      const quote = h('div', { class: 'quote' }, reader.markText(m));
      const dot = h('span', { class: 'dot' });
      dot.style.background = STYLE_SWATCH[m.style];
      const meta = h('div', { class: 'meta' }, dot, h('span', {}, `第 ${m.start.s + 1} 句`));
      const actions = h('div', { class: 'actions' });
      const bEdit = h('button', { type: 'button' }, m.note ? '改' : '写');
      const bDel = h('button', { type: 'button' }, '删');
      bEdit.addEventListener('click', (e) => {
        e.stopPropagation();
        openNote(m.id);
      });
      bDel.addEventListener('click', (e) => {
        e.stopPropagation();
        reader.removeMark(m.id);
        opts.onMarks();
        refreshNotes();
      });
      actions.appendChild(bEdit);
      actions.appendChild(bDel);
      meta.appendChild(actions);
      const card = h('div', { class: 'note' }, quote, meta);
      if (m.note) card.appendChild(h('div', { class: 'thought' }, m.note));
      card.addEventListener('click', () => reader.gotoMark(m.id));
      nBody.appendChild(card);
    }
  }

  return {
    root,
    showSelection(rect, _text) {
      if (!rect) {
        toolbar.hidden = true;
        return;
      }
      const vw = document.documentElement.clientWidth;
      const cx = Math.min(vw - 140, Math.max(140, rect.x + rect.w / 2));
      const top = rect.y > 64 ? rect.y - 10 : rect.y + rect.h + 46;
      toolbar.style.left = `${cx}px`;
      toolbar.style.top = `${top}px`;
      toolbar.style.transform = rect.y > 64 ? 'translate(-50%, -100%)' : 'translate(-50%, 0)';
      toolbar.hidden = false;
    },
    setFolio(text) {
      folio.textContent = text;
    },
    refreshNotes,
    openNote,
    searchOpen() {
      return !pSearch.hidden;
    },
    closeSearch,
    setBack,
  };
}

/** 导出成 Markdown。笔记能带走，人才敢划。 */
export function toMarkdown(title: string, marks: Mark[], textOf: (m: Mark) => string): string {
  const out: string[] = [`# ${title}`, '', `> 共 ${marks.length} 条划线`, ''];
  const sorted = marks.slice().sort((a, b) => a.start.s - b.start.s || a.start.o - b.start.o);
  for (const m of sorted) {
    const quote = textOf(m).replace(/\n+/g, ' ').trim();
    out.push(`> ${quote}`);
    if (m.note) {
      out.push('');
      out.push(m.note);
    }
    out.push('');
  }
  return out.join('\n');
}
