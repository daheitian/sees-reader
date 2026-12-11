/**
 * 本地持久化。网页版用 IndexedDB；原生端换成 SQLite，接口不变。
 *
 * M1 单文档；多文档与剪藏队列在后续版本接进来。
 */

import type { Anchor, Mark, Settings } from '@sees/reader';

const DB_NAME = 'sees-reader';
const DB_VERSION = 1;

export interface StoredState {
  settings: Settings;
  marks: Mark[];
  progress: Anchor | null;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('indexeddb open failed'));
  });
}

async function get<T>(key: string): Promise<T | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readonly');
    const req = tx.objectStore('kv').get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error ?? new Error(`get ${key} failed`));
  });
}

async function set<T>(key: string, value: T): Promise<void> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error(`set ${key} failed`));
  });
}

export const store = {
  loadSettings: () => get<Settings>('settings'),
  saveSettings: (s: Settings) => set('settings', s),
  loadMarks: async () => (await get<Mark[]>('marks')) ?? [],
  saveMarks: (m: Mark[]) => set('marks', m),
  loadProgress: () => get<Anchor | null>('progress'),
  saveProgress: (a: Anchor | null) => set('progress', a),
  loadDoc: () => get<string>('doc'),
  saveDoc: (html: string) => set('doc', html),
};

export async function loadAll(): Promise<Partial<StoredState> & { doc?: string }> {
  const [settings, marks, progress, doc] = await Promise.all([
    store.loadSettings(),
    store.loadMarks(),
    store.loadProgress(),
    store.loadDoc(),
  ]);
  return { settings, marks, progress: progress ?? null, doc };
}
