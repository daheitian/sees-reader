# sees-reader

网页先行、四端共用的阅读器书页内核。可划线、可搜索、可记想法，排版体验优先。

> 当前进度：**M1 完成** —— 书页内核 + Web 演示端，45 项端到端断言全绿。
> 架构设计的来龙去脉见 [设计文档](../交付/网页版阅读器设计文档.md)。

## 为什么这样设计

决定这个阅读器上限的，是三件不显眼的事：

1. **位置模型**：位置 = `句子序号 + 句内 UTF-16 偏移`。划线、进度、搜索、朗读、笔记共用这一套坐标。断句在导入时由确定性算法一次做对，之后换字号、换纸张、换设备、换渲染内核，句子序号都不变——所以划线永不漂移。
2. **书页内核零平台依赖**：Web 版就是内核本身；iOS/macOS 将来塞进 WKWebView，Windows 塞进 WebView2，原生壳只管书架、文件选择器和系统能力。内核只跟一个 Bridge 说话。
3. **划线不碰书籍 DOM**：用 CSS Custom Highlight API 改文字色 + overlay/underlay 两层画矢量几何。往正文插 `<span>` 会同时招来重排、锚点失效、跨内核渲染差异三个问题。

## 目录

```
sees-reader/
├── packages/reader/       # 书页内核（零平台依赖，可独立发布）
│   ├── src/
│   │   ├── sentence.ts    # 确定性断句
│   │   ├── segment.ts     # 句子索引与包装
│   │   ├── position.ts    # Point ↔ DOM 双向映射
│   │   ├── search.ts      # 全文搜索（跨句匹配）
│   │   ├── layout.ts      # 分页几何、位置锚点
│   │   ├── marks.ts       # 三层划线绘制
│   │   ├── compress.ts    # 中文标点挤压
│   │   ├── bridge.ts      # 跨端桥接消息
│   │   └── reader.css     # 纸张与排版
│   └── test/              # 30 个单元测试
├── apps/web/              # Web 演示端（外壳 UI + IndexedDB 持久化）
├── scripts/
│   ├── emit-schema.mjs    # 桥接消息 → JSON Schema（CI 门禁）
│   └── verify.mjs         # Playwright 端到端校验（45 项）
└── .verify/               # 校验截图
```

## 本地运行

需要 Node ≥ 20。

```bash
npm install
npm run dev          # http://127.0.0.1:5173
```

## 验证

```bash
npm run typecheck    # 全仓 TypeScript 检查
npm test             # 单元测试（30 项）
npm run verify       # 端到端校验（45 项，需本机 Chrome 或 Edge）
```

端到端校验覆盖：7 种排版设置切换后划线不漂移、叠加层与文字重合、进度恢复、选区建划线、搜索高亮、跳转返回、持久化、控制台零报错。

## 已实现

- 分页 / 滚动两种模式，单栏 / 双栏，行宽封顶居中
- 6 种纸张主题（含夜间与 OLED 黑），宋 / 楷 / 黑三字体，字号行高段距对齐可调
- 中文标点挤压：逐字量真实墨迹边界，没空白可让时撤销挤压
- 6 种划线样式（黄 / 蓝 / 粉底色 + 双线 / 点线 / 波浪），点击划线写想法
- 全文搜索：跨句匹配、上下文预览、页内高亮、结果跳转与「返回上一处」
- 复制引用（引文 + 书名 + 句位置）、划线导出 Markdown
- 进度自动保存与精确恢复；IndexedDB 持久化
- 键盘翻页、点击左右翻页、触屏滑动翻页；窄屏自适应

## 路线

| 阶段 | 内容 | 状态 |
|---|---|---|
| M1 | 书页内核 + Web 端 + 位置模型 | ✅ 完成 |
| M2 | 出版方样式优先级、目录、书签、阅读统计 | 进行中 |
| M3 | 桥接契约 + WebKit/Chromium 双内核测试 | Schema 门禁已就位 |
| M4 | HLC CRDT 同步 + 冲突 UI + WebDAV/S3 | 待办 |
| M5 | iOS / macOS WKWebView、Windows WebView2 壳 | 待办 |

剪藏文章、播客、视频的统一阅读在 M2 之后接入——内核的内容层是 `yy-content` 容器 + 白名单消毒，剪藏内容净化后即可喂进来。

## 许可

MIT。
