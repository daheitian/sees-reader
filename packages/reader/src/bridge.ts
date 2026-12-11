/**
 * 桥接契约 —— 书页内核与外壳之间唯一的通信面。
 *
 * 内核不知道自己在浏览器、WKWebView 还是 WebView2 里跑，只跟一个桥接对象说话。
 * 消息结构由下面两张表定义，TS 类型从表里推导出来，JSON Schema 也从同一张表
 * 生成（scripts/emit-schema.mjs），所以类型、运行时校验、Schema 三者不会漂移。
 *
 * 改消息字段的规矩：先改这里的表 → 重跑 schema → 更新各端解析测试。
 */

import type { Anchor, Mark, Point, Settings } from './types.js';

export type FieldKind =
  | 'string'
  | 'number'
  | 'boolean'
  | 'string|null'
  | 'Point'
  | 'Point|null'
  | 'Mark[]'
  | 'Settings'
  | 'Anchor|null'
  | 'Rect|null';

export type Rect = { x: number; y: number; w: number; h: number };

type FieldValue<K extends FieldKind> = K extends 'string'
  ? string
  : K extends 'number'
    ? number
    : K extends 'boolean'
      ? boolean
      : K extends 'string|null'
        ? string | null
        : K extends 'Point'
          ? Point
          : K extends 'Point|null'
            ? Point | null
            : K extends 'Mark[]'
              ? Mark[]
              : K extends 'Settings'
                ? Settings
                : K extends 'Anchor|null'
                  ? Anchor | null
                  : K extends 'Rect|null'
                    ? Rect | null
                    : never;

/** 外壳 → 内核。 */
export const HOST_MESSAGES = {
  init: { html: 'string', marks: 'Mark[]', settings: 'Settings', progress: 'Anchor|null' },
  setMarks: { marks: 'Mark[]' },
  setSettings: { settings: 'Settings' },
  setProgress: { progress: 'Anchor|null' },
  ping: {},
} as const satisfies Record<string, Record<string, FieldKind>>;

/** 内核 → 外壳。 */
export const READER_MESSAGES = {
  ready: {},
  progress: { anchor: 'Anchor|null' },
  marksChanged: { marks: 'Mark[]' },
  settingsChanged: { settings: 'Settings' },
  selection: { has: 'boolean', text: 'string', start: 'Point|null', end: 'Point|null', rect: 'Rect|null' },
  markTapped: { id: 'string', rect: 'Rect|null' },
  error: { message: 'string' },
} as const satisfies Record<string, Record<string, FieldKind>>;

type Shape<T extends Record<string, FieldKind>> = { [K in keyof T]: FieldValue<T[K]> };

export type HostMessage = {
  [K in keyof typeof HOST_MESSAGES]: { type: K } & Shape<(typeof HOST_MESSAGES)[K]>;
}[keyof typeof HOST_MESSAGES];

export type ReaderMessage = {
  [K in keyof typeof READER_MESSAGES]: { type: K } & Shape<(typeof READER_MESSAGES)[K]>;
}[keyof typeof READER_MESSAGES];

export const CONTRACT_VERSION = 1;

function isPoint(v: unknown): v is Point {
  if (!v || typeof v !== 'object') return false;
  const p = v as Record<string, unknown>;
  return typeof p.s === 'number' && typeof p.o === 'number' && Number.isFinite(p.s) && Number.isFinite(p.o);
}

function isMark(v: unknown): v is Mark {
  if (!v || typeof v !== 'object') return false;
  const m = v as Record<string, unknown>;
  return (
    typeof m.id === 'string' &&
    isPoint(m.start) &&
    isPoint(m.end) &&
    typeof m.style === 'string' &&
    typeof m.note === 'string' &&
    typeof m.createdAt === 'number' &&
    typeof m.updatedAt === 'number'
  );
}

function isRect(v: unknown): v is Rect {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return typeof r.x === 'number' && typeof r.y === 'number' && typeof r.w === 'number' && typeof r.h === 'number';
}

/** 运行时校验。契约测试用，也用于过滤外壳发来的脏消息。 */
export function validateField(kind: FieldKind, v: unknown): boolean {
  switch (kind) {
    case 'string':
      return typeof v === 'string';
    case 'number':
      return typeof v === 'number' && Number.isFinite(v);
    case 'boolean':
      return typeof v === 'boolean';
    case 'string|null':
      return v === null || typeof v === 'string';
    case 'Point':
      return isPoint(v);
    case 'Point|null':
      return v === null || isPoint(v);
    case 'Mark[]':
      return Array.isArray(v) && v.every(isMark);
    case 'Settings':
      return !!v && typeof v === 'object' && typeof (v as Settings).size === 'number';
    case 'Anchor|null':
      return v === null || (isPoint(v as unknown as Point) && typeof (v as Anchor).dy === 'number');
    case 'Rect|null':
      return v === null || isRect(v);
    default:
      return false;
  }
}

export function validateMessage(
  table: Record<string, Record<string, FieldKind>>,
  msg: unknown,
): { ok: true } | { ok: false; reason: string } {
  if (!msg || typeof msg !== 'object') return { ok: false, reason: 'not an object' };
  const m = msg as Record<string, unknown>;
  if (typeof m.type !== 'string') return { ok: false, reason: 'missing type' };
  const spec = table[m.type];
  if (!spec) return { ok: false, reason: `unknown type: ${m.type}` };
  for (const key of Object.keys(spec)) {
    if (!validateField(spec[key] as FieldKind, m[key])) {
      return { ok: false, reason: `field ${m.type}.${key} invalid (expected ${spec[key] as string})` };
    }
  }
  return { ok: true };
}

export interface Bridge {
  post(msg: ReaderMessage): void;
  on(handler: (msg: HostMessage) => void): void;
}

/**
 * 建一个桥接对象。内核优先用宿主注入的传输通道；都没有就退回本地回调，
 * 网页版就是这样跑的 —— 内核照常工作，只是把消息交给同一个 JS 上下文里的外壳。
 */
export function createBridge(local?: {
  post?: (msg: ReaderMessage) => void;
  on?: (handler: (msg: HostMessage) => void) => void;
}): Bridge {
  const w = window as unknown as {
    webkit?: { messageHandlers?: { yy?: { postMessage(m: unknown): void } } };
    yyNative?: { postMessage(m: string): void };
    chrome?: { webview?: { postMessage(m: unknown): void } };
  };

  let send: (m: ReaderMessage) => void;
  if (w.webkit?.messageHandlers?.yy) {
    send = (m) => (w.webkit as { messageHandlers: { yy: { postMessage(m: unknown): void } } }).messageHandlers.yy.postMessage(m);
  } else if (w.yyNative?.postMessage) {
    send = (m) => (w.yyNative as { postMessage(m: string): void }).postMessage(JSON.stringify(m));
  } else if (w.chrome?.webview?.postMessage) {
    send = (m) => (w.chrome as { webview: { postMessage(m: unknown): void } }).webview.postMessage(m);
  } else {
    send = (m) => local?.post?.(m);
  }

  return {
    post: send,
    on: (handler) => {
      local?.on?.(handler);
      window.addEventListener('message', (ev) => {
        const data = (ev as MessageEvent).data;
        if (!data || typeof data !== 'object' || typeof (data as { type?: unknown }).type !== 'string') return;
        const res = validateMessage(HOST_MESSAGES as unknown as Record<string, Record<string, FieldKind>>, data);
        if (res.ok) handler(data as HostMessage);
      });
    },
  };
}
