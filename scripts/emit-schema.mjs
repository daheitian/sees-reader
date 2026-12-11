/**
 * 从桥接消息表生成 JSON Schema，并校验它没有漂移。
 *
 * 消息表（packages/reader/src/bridge.ts）是唯一真相来源：TS 类型从它推导，
 * 运行时校验从它读，JSON Schema 也从这里生成。三者不会各说各话。
 *
 *   node scripts/emit-schema.mjs          写出 schema
 *   node scripts/emit-schema.mjs --check  校验仓库里的 schema 与表一致，不一致则非零退出
 */

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const dist = resolve(root, 'packages/reader/dist/index.js');
const out = resolve(root, 'packages/reader/schema/bridge-messages.schema.json');

if (!existsSync(dist)) {
  console.error('找不到 packages/reader/dist/index.js —— 先跑 npm run build -w @sees/reader');
  process.exit(2);
}

const mod = await import(pathToFileURL(dist).href);
const { HOST_MESSAGES, READER_MESSAGES, CONTRACT_VERSION } = mod;

const DEFS = {
  Point: {
    type: 'object',
    required: ['s', 'o'],
    additionalProperties: false,
    properties: { s: { type: 'integer', minimum: 0 }, o: { type: 'integer', minimum: 0 } },
  },
  Anchor: {
    type: 'object',
    required: ['s', 'o', 'dy'],
    additionalProperties: false,
    properties: {
      s: { type: 'integer', minimum: 0 },
      o: { type: 'integer', minimum: 0 },
      dy: { type: 'number' },
    },
  },
  Rect: {
    type: 'object',
    required: ['x', 'y', 'w', 'h'],
    additionalProperties: false,
    properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } },
  },
  MarkStyle: { type: 'string', enum: ['yellow', 'blue', 'pink', 'underline', 'dotted', 'wave'] },
  Mark: {
    type: 'object',
    required: ['id', 'start', 'end', 'style', 'note', 'createdAt', 'updatedAt'],
    additionalProperties: false,
    properties: {
      id: { type: 'string' },
      start: { $ref: '#/$defs/Point' },
      end: { $ref: '#/$defs/Point' },
      style: { $ref: '#/$defs/MarkStyle' },
      note: { type: 'string' },
      createdAt: { type: 'number' },
      updatedAt: { type: 'number' },
    },
  },
  Settings: {
    type: 'object',
    required: ['paper', 'font', 'size', 'lineHeight', 'paraGap', 'indent', 'justify', 'cols', 'mode', 'padX', 'padY', 'maxColW'],
    additionalProperties: false,
    properties: {
      paper: { type: 'string', enum: ['plain', 'paper', 'reed', 'lead', 'night', 'dark'] },
      font: { type: 'string', enum: ['serif', 'kai', 'sans'] },
      size: { type: 'number' },
      lineHeight: { type: 'number' },
      paraGap: { type: 'number' },
      indent: { type: 'number' },
      justify: { type: 'boolean' },
      cols: { type: 'integer', enum: [1, 2] },
      mode: { type: 'string', enum: ['paginated', 'scrolled'] },
      padX: { type: 'number' },
      padY: { type: 'number' },
      maxColW: { type: 'number' },
    },
  },
};

/** 表里的类型记号 → JSON Schema 片段。 */
function fieldSchema(kind) {
  switch (kind) {
    case 'string':
      return { type: 'string' };
    case 'number':
      return { type: 'number' };
    case 'boolean':
      return { type: 'boolean' };
    case 'string|null':
      return { type: ['string', 'null'] };
    case 'Point':
      return { $ref: '#/$defs/Point' };
    case 'Point|null':
      return { oneOf: [{ $ref: '#/$defs/Point' }, { type: 'null' }] };
    case 'Mark[]':
      return { type: 'array', items: { $ref: '#/$defs/Mark' } };
    case 'Settings':
      return { $ref: '#/$defs/Settings' };
    case 'Anchor|null':
      return { oneOf: [{ $ref: '#/$defs/Anchor' }, { type: 'null' }] };
    case 'Rect|null':
      return { oneOf: [{ $ref: '#/$defs/Rect' }, { type: 'null' }] };
    default:
      throw new Error(`未知的字段类型：${kind}`);
  }
}

function messageSchema(table) {
  const variants = [];
  for (const type of Object.keys(table)) {
    const spec = table[type];
    const properties = { type: { const: type } };
    const required = ['type'];
    for (const key of Object.keys(spec)) {
      properties[key] = fieldSchema(spec[key]);
      required.push(key);
    }
    variants.push({ type: 'object', required, additionalProperties: false, properties });
  }
  return { oneOf: variants };
}

const schema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://sees.dev/schema/bridge-messages.schema.json',
  title: 'sees-reader 桥接契约',
  description: '书页内核与外壳之间的消息结构。由 scripts/emit-schema.mjs 从 bridge.ts 的消息表生成，请勿手改。',
  'x-contract-version': CONTRACT_VERSION,
  $defs: DEFS,
  properties: {
    host: messageSchema(HOST_MESSAGES),
    reader: messageSchema(READER_MESSAGES),
  },
};

const text = `${JSON.stringify(schema, null, 2)}\n`;
const check = process.argv.includes('--check');

if (check) {
  let current = '';
  try {
    current = await readFile(out, 'utf8');
  } catch {
    console.error(`schema 文件不存在：${out}`);
    process.exit(1);
  }
  if (current !== text) {
    console.error('桥接契约漂移：schema 与 bridge.ts 的消息表不一致。');
    console.error('跑 `node scripts/emit-schema.mjs` 重新生成，并同步更新各端解析测试。');
    process.exit(1);
  }
  const hostN = Object.keys(HOST_MESSAGES).length;
  const readerN = Object.keys(READER_MESSAGES).length;
  console.log(`契约一致 · 外壳→内核 ${hostN} 种，内核→外壳 ${readerN} 种`);
} else {
  await writeFile(out, text, 'utf8');
  console.log(`已写入 ${out}`);
}
