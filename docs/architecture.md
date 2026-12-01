# 架构

Zotero 9–10.x 插件：在 PDF 阅读器工具栏加一个 Σ 按钮，把带 `mathtool` tag 或旧前缀的
自由文本标注渲染成 KaTeX overlay（文本 + `$...$` 行内公式 + `$$...$$` 块级公式），并隐藏
页面上的原始源码。双击渲染结果可再次编辑。

## 运行形态

- 插件跑在 Zotero 主进程的 bootstrap 沙箱：`addon/bootstrap.js` 调 `src/hooks.ts`。
- 插件单例挂在 `Zotero.MathTool`（`package.json` 的 `addonInstance`）。`LatexMathTool`
  只做生命周期接线；每个 reader 的 runtime（含 observer/定时器句柄）、渲染缓存与逐
  reader 标记登记在 `src/kernel/state.ts` 的 `state` 里（WeakMap/WeakSet/Map/Set），模块之间通过
  函数调用协作，不互相持有实例引用。
- 每个 PDF reader 有自己的 iframe 窗口（`reader._window`）。PDF 页面、标注层、工具栏
  **在同一个文档**里；overlay 就挂在这个文档上。
- 标注 rect 存的是 PDF 单位（pt，不随缩放变化）；overlay 容器按当前页 viewport 换算成
  CSS px 定位，内部内容按 PDF 单位排版后再 `transform: scale(zoom)` 跟随缩放。

## 启动与 reader 生命周期

1. `hooks.onStartup`：等 `initializationPromise` / `unlockPromise` / `uiReadyPromise` →
   `initLocale()` → `new LatexMathTool()` → `startup()`。
2. `startup()`（`src/mathTool.ts`）把 `ensureReader` 注入 `startToolbarIntegration`
   注册 `renderToolbar` 监听，并对启动时已打开的 PDF reader 补一次 `ensureReader`。
3. `renderToolbar` 事件 → `appendToolbarButton`（`insert/toolbar.ts`：注入 Σ 并重定位）+
   `ensureReader`（`reader/init.ts`）。
4. `ensureReader` 幂等、并发去重（共享 in-flight Promise）。`initializeReaderRuntime` 先 patch
   `reader.uninit`（同时充当"reader 已关闭"信号），再等 `_waitForReader`、
   `primaryView.initializedPromise`、PDF 窗口就绪 → patch 标注管理器 → 挂 `resize` → 登记
   runtime → 启动 observer → 首轮渲染。每个等待都与取消信号 race：插件 shutdown 或 reader
   关闭时初始化以 `ReaderInitCancelled` 结束，不登记 runtime、不碰页面。
5. 关闭：`disposeWindow`（按窗口，容忍死 wrapper）、`patchReaderUninit`（按 reader）、
   `shutdown`（插件卸载：先让挂在 Zotero 对象上的补丁短路、取消 in-flight 初始化并清空
   in-flight 表，再清理全部 runtime 与页面上的 overlay / 原文隐藏状态）。observer、监听、
   document 引用的清理收敛在 `src/reader/dispose.ts` 的 `disposeRuntime`；overlay 与原文隐藏只在
   插件卸载时清，reader 关闭时文档本身销毁，不必再扫。

## 模块

代码按功能切面分目录：入口门面（`mathTool.ts`）→ 功能切面（`insert`、`edit`、`render`、
`reader`，以及数据层 `annotations`、`pdf`）→ 内核 `kernel` → 纯内容层 `richText`。目录之间
的允许依赖由 `test/unit/module-layers.test.ts` 强制。各目录职责：

| 路径                                                     | 职责                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/index.ts` / `addon.ts` / `hooks.ts` / `mathTool.ts` | 插件注册、生命周期钩子、`LatexMathTool` 门面（`startup` / `shutdown` / `disposeWindow`）。                                                                                                                                                                                          |
| `src/richText/`                                          | 纯内容层：`parse.ts`（tag/legacy 前缀、`$` 语法 → `RichDocument`）、`render.ts`（→ HTML，KaTeX 渲染函数由调用方注入）、`layout.ts`（纯公式判定、legacy 迁移）。不依赖 Zotero 运行时 / DOM / KaTeX。                                                                                 |
| `src/kernel/`                                            | 叶子件：`types`、`constants`、`state`（插件级共享可变状态）、`styles`（样式注入与 KaTeX 字体 data URL 内联）、`katex` + `katexFonts`（HTML 渲染与缓存 / 20 个 woff2）、`dom`（增量写入）、`util`、`log`、`realm`（跨 realm 克隆）、`initCancelled`（初始化取消错误与过滤 helper）。 |
| `src/pdf/`                                               | `geometry`（PDF/视口坐标换算、页码、缩放、点击位置）、`measure`（内容尺寸测量，只量不读标注）、`docs`（reader 文档/iframe 发现与 PDF 窗口等待）。                                                                                                                                   |
| `src/annotations/`                                       | `read`（只读访问、解析缓存、`readerHasMath`）、`write`（创建/更新、`mathtool` tag、`pageLabel`、rect 写回）、`colors`（调色板与颜色偏好）。                                                                                                                                         |
| `src/render/`                                            | `renderer`（渲染调度、MutationObserver、每轮渲染）、`overlay`（overlay DOM 与 fit 布局）、`hiding`（隐藏/恢复原文控件）。                                                                                                                                                           |
| `src/insert/`                                            | `toolbar`（Σ 按钮注入/定位与工具栏文档监听）、`mode`（插入模式、原生工具监视、点击接管、原生标注兜底）、`buttons`（按钮集合与 active 状态）、`bridge`（注入 reader 初始化入口）、`labels`（原生工具按钮标签识别）。                                                                 |
| `src/edit/`                                              | `clickToEdit`（选中与"再点一下"打开编辑器）、`dialog`（编辑器弹窗与保存前测量）、`save`（编辑器源码显示与规范化）。                                                                                                                                                                 |
| `src/reader/`                                            | `init`（`ensureReader`，幂等 + 并发去重）、`dispose`（释放 runtime）、`patches/manager` / `patches/view` / `patches/uninit`（三个 Zotero 补丁点）。                                                                                                                                 |
| `src/dev/`                                               | `diagnostics`：dev-only 诊断日志；调用点包 `__env__` 分支或函数内部早退，生产构建无输出。                                                                                                                                                                                           |
| `src/utils/`                                             | 最小化的 `ztoolkit`（`getGlobal`）与 FTL 本地化初始化。                                                                                                                                                                                                                             |
| `src/styles.css`                                         | overlay、编辑器、按钮的样式（打包进 bundle，运行时注入文档）。                                                                                                                                                                                                                      |
| `addon/`                                                 | `manifest.json`、`bootstrap.js`、`locale/*/addon.ftl`、图标。                                                                                                                                                                                                                       |
| `test/unit/`                                             | `richText.test.ts`（纯内容层单测）、`module-layers.test.ts`（目录分层校验）。                                                                                                                                                                                                       |

### 模块依赖

- 依赖方向按目录单向，箭头指向被依赖者：`reader` → `insert` → `render` → `edit` →
  `annotations` → `pdf` → `kernel` → `richText`（入口文件在 `reader` 之上，可依赖全部）。
  `dev/` 可被任何切面静态 import，但只在开发构建里有输出：调用点包 `__env__` 分支，
  或函数内部早退。规则表在 `test/unit/module-layers.test.ts` 的 `LAYER_RULES` 里，
  改目录结构时它会报错，CI 的 `layers` job 也会跑。
- `addon/bootstrap.js` 每次 `startup` 都重新 `loadSubScript` 整个 bundle，所以
  `src/kernel/state.ts` 的 `state` 生命周期是"一次插件启动"；挂在 Zotero 对象/DOM 上的
  监听与 observer 仍需在 shutdown 时显式清理。
- 跨模块共享的可变状态只有 `src/kernel/state.ts` 的 `state`；模块之间不互相持有对方实例，
  逐 reader 的 runtime 通过参数传递并登记在 `state.runtimes`。原因与拆分过程见
  [module-split](../.agents/notes/module-split.md)，目录切面见
  [module-layout](../.agents/notes/module-layout.md)。
- `src/insert/mode.ts` 与 `src/reader/init.ts` 天然互需（插入后要确保 runtime，初始化又要
  patch 标注管理器并回调捕获）。初始化入口由 `mathTool.startup` 经
  `startToolbarIntegration` 注入到 `src/insert/bridge.ts`，两边不直接 import。

## 插入与编辑流程

Σ 按钮 → `activateNativeTextInsertMode`：把阅读器工具切到 `pointer`，装上捕获期
`pointerup` / `click` 监听（`installDirectPDFClickHandlers`），并用 `startToolMonitor`
监视工具状态（基线 + 连续 2 次偏离判定）；用户切走工具即取消本次插入。

用户点击页面后，插件在捕获期接管点击，用点击位置调 `openEditorInDocument`，保存时
`createAnnotationWithManager`。标注管理器补丁里的 `captureNativeTextAnnotation` 是兜底：
如果 Zotero 原生文本工具仍先建出了标注（例如工具状态竞态），就在 `addAnnotation` 返回时
`captureNativeTextAnnotation` → `completeNativeMathAnnotation` 打开编辑器，保存时走
`updateManagerAnnotation`。

保存路径：`normalizeEditorSource`（新建时解析不出公式就整段包成 `$$...$$`）→ 在编辑器
iframe 内测量内容尺寸 → 写 `position.rects` → 新建或更新标注（内容写 `comment`，tag 补
`{ name: "mathtool" }`，颜色和 rect 按需更新）→ 触发渲染。

单击已选中的 overlay（双击的第二下）→ `installRenderedFormulaDblClickHandler` 的 click
分支 → `openEditorInDocument`（编辑已有）→ `updateManagerAnnotationByID`。`dblclick`
只拦截原生编辑，不直接打开编辑器。

## 渲染链路

触发源是观察文档上的 MutationObserver、窗口 `resize` 和缩放变化；防抖、调用顺序、每步
开销与缓存见 [performance.md](performance.md#热路径)。

- overlay DOM：每页一个 `.zotero-latex-math-page-overlay` 容器，每条标注一个
  `.zotero-latex-math-manager-render`。
- 纯公式用 `.zotero-latex-math-fit-content`（贴合内容），文本+公式混排用
  `.zotero-latex-math-rich-content`（固定宽度换行）。
- 原文隐藏：给 textarea 加 `RAW_HIDDEN_CLASS`；匹配以 `data-id`（标注 id）优先，
  无 id 才回退 value 匹配。
- 坐标系换算：`getViewportRect` 把 PDF 单位 rect 换成当前页 viewport 的 CSS 像素。

细节（语法、几何、缓存）见 [rich-text.md](rich-text.md) 和 [performance.md](performance.md)。

## 对 Zotero 的补丁点

全部是包装/监听，不改 Zotero 源码。

| 位置                                                                              | 目的                                                                                                                                                                    |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `annotationManager.addAnnotation` / `setAnnotations` / `updateAnnotations`        | 捕获新建的标注、在 partial 更新后重新判断是否需要渲染、清理残留隐藏。                                                                                                   |
| `annotationManager._save`（可选兼容）                                             | Zotero 10.x 不存在，包装不会触发；仅为旧版保留。                                                                                                                        |
| `_primaryView` / `_secondaryView` / `_lastView` 的 `adjustTextAnnotationPosition` | 拖动左右边框后按渲染内容返回 rect，并绕过 Zotero 对单行文本按源码回收宽度（上限 300pt）的规则。manager 持有的是调用时才读 view 方法的闭包，所以 patch view 生效。(源码) |
| `reader.uninit`                                                                   | reader 关闭时清理 runtime。                                                                                                                                             |
| `renderToolbar` 事件                                                              | 注入并重定位 Σ 按钮。                                                                                                                                                   |
| 阅读器文档上的捕获期 `dblclick`                                                   | 拦截原生编辑；打开编辑器由已选中标注的 click 分支负责。                                                                                                                 |
| PDF iframe 内捕获期 `click`                                                       | Σ 模式下的插入位置。                                                                                                                                                    |
