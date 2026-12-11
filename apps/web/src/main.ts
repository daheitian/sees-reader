import '@sees/reader/reader.css';
import './app.css';
import { DEFAULT_SETTINGS, Reader, type Mark, type Settings } from '@sees/reader';
import { DEMO_HTML, DEMO_TITLE } from './demo';
import { loadAll, store } from './store';
import { createUI, toMarkdown } from './ui';

async function main(): Promise<void> {
  const saved = await loadAll();
  let settings: Settings = { ...DEFAULT_SETTINGS, ...(saved.settings ?? {}) };
  let marks: Mark[] = saved.marks ?? [];

  /**
   * 左右边距跟着视口走：宽屏要避开左侧图标栏，窄屏图标栏挪到底部、边距收窄。
   * 这是外壳的事 —— 内核不知道图标栏存在。
   */
  function fit(s: Settings): Settings {
    const w = document.documentElement.clientWidth;
    const padX = w < 720 ? 20 : 76;
    return s.padX === padX ? s : { ...s, padX };
  }

  settings = fit(settings);

  const reader = new Reader({
    onMessage: (msg) => {
      switch (msg.type) {
        case 'selection':
          ui.showSelection(msg.has ? msg.rect : null, msg.text);
          break;
        case 'progress':
          void store.saveProgress(msg.anchor);
          ui.setFolio(folioText());
          break;
        case 'marksChanged':
          marks = msg.marks;
          void store.saveMarks(marks);
          ui.refreshNotes();
          break;
        case 'markTapped':
          ui.openNote(msg.id);
          break;
        default:
          break;
      }
    },
  });

  function folioText(): string {
    if (settings.mode !== 'paginated') return '';
    return `${reader.currentPage + 1} / ${reader.pageCount}`;
  }

  const ui = createUI({
    reader,
    title: DEMO_TITLE,
    getSettings: () => settings,
    onSettings: (next) => {
      settings = fit(next);
      reader.applySettings(settings);
      void store.saveSettings(settings);
      ui.setFolio(folioText());
    },
    getMarks: () => marks,
    onMarks: () => {
      marks = reader.getMarks();
    },
    onExport: () => {
      const md = toMarkdown(DEMO_TITLE, marks, (m) => reader.markText(m));
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${DEMO_TITLE}-划线.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
  });

  // 视口变化时重新算边距，再让内核重排
  window.addEventListener('resize', () => {
    const next = fit(settings);
    if (next !== settings) {
      settings = next;
      reader.applySettings(settings);
    }
    ui.setFolio(folioText());
  });

  reader.load(saved.doc ?? DEMO_HTML);
  reader.setMarks(marks);
  reader.applySettings(settings, true);
  reader.restoreProgress(saved.progress ?? null);
  ui.setFolio(folioText());
  ui.refreshNotes();

  // 字体到位后重跑标点挤压 —— 量测用的是真实渲染字体
  if (document.fonts?.ready) {
    void document.fonts.ready.then(() => {
      reader.applySettings(settings, true);
      reader.restoreProgress(saved.progress ?? null);
      ui.setFolio(folioText());
    });
  }

  // 供端到端校验脚本使用
  (window as unknown as { __reader: Reader }).__reader = reader;
  (window as unknown as { __ready: boolean }).__ready = true;
}

void main();
