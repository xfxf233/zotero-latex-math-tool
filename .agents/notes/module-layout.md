---
status: implemented
proposed: 2026-12
settled: 2026-12
---

# src 的目录切面：从 26 个平铺模块到按职责分目录

## 问题

[module-split](module-split.md) 之后，`src/` 有 36 个 TS 文件 5652 行，其中 `src/math/`
26 个文件 4880 行全部平铺。import 图本身是健康的（环为 0），问题在导航和约束：

1. 平铺不表达层次：`types.ts`（60 行）和 `insert.ts`（539 行）并排，看不出谁能依赖谁。
2. 依赖方向只写在 [architecture.md](../../docs/architecture.md) 里，不写在目录上。
3. 三个文件是按行数切的，不是按职责切的：`insert.ts` 同时管工具栏注入、插入模式、
   点击捕获与原生兜底；`renderer.ts` 同时管渲染管线与"选中后再点一下"的交互；
   `patches.ts` 同时管 manager / view / uninit 三个补丁点。
4. `diagnostics.ts` 是 dev-only（265 行），却被 `insert` / `renderer` / `annotations`
   静态 import，而它反过来 import 四个切面。它没有多拉模块进生产图（`geometry`、
   `hiding`、`toolbarLabels` 本来就在），代价是分层开了反向口子、265 行 dev 代码留在
   模块图上、且它复制了 6 个模块的内部结构知识。

## 决策

### 目录

```
src/
├─ index.ts  addon.ts  hooks.ts  mathTool.ts     入口与门面
├─ richText/                                     纯内容层：不碰 Zotero 运行时 / DOM / KaTeX
│    parse.ts  render.ts  layout.ts
├─ kernel/                                       叶子件：不属于任何切面，也不依赖任何切面
│    types.ts  constants.ts  state.ts  styles.ts  initCancelled.ts
│    katex.ts  katexFonts.ts  dom.ts  util.ts  log.ts  realm.ts
├─ pdf/                                          PDF 坐标、尺寸测量、reader 文档发现
│    geometry.ts  measure.ts  docs.ts
├─ annotations/                                  标注数据：读 / 写 / 颜色
│    read.ts  write.ts  colors.ts
├─ render/                                       渲染管线与 overlay
│    renderer.ts  overlay.ts  hiding.ts
├─ insert/                                       Σ 按钮与插入模式
│    toolbar.ts  mode.ts  buttons.ts  bridge.ts  labels.ts
├─ edit/                                         编辑入口与编辑器
│    clickToEdit.ts  dialog.ts  save.ts
├─ reader/                                       一个 reader 的生命周期
│    init.ts  dispose.ts
│    patches/  manager.ts  view.ts  uninit.ts
└─ dev/                                          只开发构建用
     diagnostics.ts
```

`src/utils/`（`ztoolkit.ts`、`locale.ts`）不动。文件总数 36 → 43：`insert` +3、
`patches` +2、`renderer` +1、`editor` +1。

### 依赖规则

| 目录（或文件） | 允许依赖                                                              |
| -------------- | --------------------------------------------------------------------- |
| `richText/`    | 无                                                                    |
| `kernel/`      | `richText/`                                                           |
| `pdf/`         | `kernel/`、`richText/`                                                |
| `annotations/` | `kernel/`、`pdf/`、`richText/`                                        |
| `edit/`        | `kernel/`、`pdf/`、`annotations/`、`richText/`                        |
| `render/`      | `kernel/`、`pdf/`、`annotations/`、`edit/`、`richText/`               |
| `insert/`      | `kernel/`、`pdf/`、`annotations/`、`edit/`、`render/`、`richText/`    |
| `reader/`      | `kernel/`、`pdf/`、`annotations/`、`render/`、`insert/`、`richText/`  |
| `dev/`         | 任何目录；只在开发构建里有输出（调用点包 `__env__` 分支或函数内早退） |
| `src/utils/`   | 任何目录可用；它不反向依赖上面任何目录                                |
| 根上 4 个入口  | 全部                                                                  |

规则由 `test/unit/module-layers.test.ts`（`npm run test:layers`）强制：扫 `src/**/*.ts`
的 import 图，断言相对 import 可解析、图无环、跨目录 import 在表内，规则表就是脚本里的
`LAYER_RULES`。`dev/` 是唯一允许反向依赖的目录；若它继续变胖，再改成"只收快照参数"。

外部 import（`katex` 包、`package.json`、`*.css`、`*.woff2`）不计入目录边。

### 切分方式

只移动代码、不改逻辑；26 个 `src/math/` 文件里只有 4 处真的拆开，其余是搬家或改名：

| 现文件                       | 去向                                         | 方向                              |
| ---------------------------- | -------------------------------------------- | --------------------------------- |
| `insert.ts`                  | `insert/{toolbar,mode,buttons,bridge}.ts`    | `toolbar → mode → buttons/bridge` |
| `renderer.ts`                | `render/renderer.ts` + `edit/clickToEdit.ts` | `render → edit`，只传 `onSaved`   |
| `patches.ts`                 | `reader/patches/{manager,view,uninit}.ts`    | `manager → view`                  |
| `editor.ts`                  | `edit/{dialog,save}.ts`                      | `dialog → save`                   |
| `annotationData.ts`          | `annotations/read.ts`（改名）                |                                   |
| `annotations.ts`             | `annotations/write.ts`（改名）               |                                   |
| `katex.ts` / `katexFonts.ts` | `kernel/{katex,katexFonts}.ts`（搬家）       |                                   |
| `readerDocs.ts`              | `pdf/docs.ts`（改名）                        |                                   |
| `readerInitCancel.ts`        | `kernel/initCancelled.ts`（改名）            |                                   |
| `toolbarLabels.ts`           | `insert/labels.ts`（改名）                   |                                   |
| 其余 15 个                   | 同名搬进对应目录                             |                                   |

几处被迫的取舍：

- **按钮集合与 active 状态下沉到 `insert/buttons.ts`**：工具栏与插入模式都要读写它，否则
  两个文件会互相 import。
- **注入的 reader 初始化入口放 `insert/bridge.ts`**：插入模式要 ensure runtime，初始化又要
  回调捕获入口；直接互相 import 会成环。
- **`clickToEdit` 不 import `render/`**：保存后重新渲染走安装时传入的 `onSaved`。
- **`resizeAnnotationRect` 从 `pdf/measure` 移到 `annotations/write`**：它要读标注 rect，
  留在 measure 会让 `pdf/` 反向依赖 `annotations/`。`pdf/measure` 从此只量尺寸、不碰标注。
- **KaTeX 薄封装与字体放 `kernel/`，不单独开 `katex/`**：`katex.ts` 要 `state` 的 HTML
  缓存，`kernel/styles.ts` 要内联字体，分两个目录必然成环；两者又都是外部库的胶水，
  和 `log`/`dom` 同级。将来它长出真正的渲染逻辑、且缓存移出 `state` 后再拆。
- **`kernel/` 的准入条件**：不属于任何切面，且只依赖 `richText/` 与外部包。否则它会慢慢
  长成第二个 `utils/`。
- **`richText/parse.ts` 的三个标注适配函数不搬**（`isMathAnnotationLike` /
  `getMathContentForAnnotation` / `hasMathTag`）：它们只操作 plain object、被
  `test/unit/richText.test.ts` 直接覆盖；搬进 `annotations/read.ts` 会让纯内容层单测跨进
  插件侧模块，换不来实际收益。"纯内容层"的准确含义是**不依赖 Zotero 运行时、DOM 与
  KaTeX**，这条仍然成立。

## 考虑过但没选的

- **在 `src/math/` 内部再按技术层分**（`utils/`、`services/`、`dom/`）：技术层目录最后都会
  变成垃圾桶，而且不能回答"改这个功能要动哪些文件"。
- **在表里承认 `katex → kernel` 这处目录级环**：可行，但等于给闭包规则开一个永久例外；
  把两者并入 `kernel/` 更简单。
- **把 `renderer` 拆成 `scheduler` / `observer` / `pass` 三个文件**：observer 回调里要调
  `scheduleRender`，调度又要调渲染轮次，轮次又要装 observer，拆开需要三处回调注入，落在
  热路径上不划算。
- **保留迁移期的 `legacy` 规则**：`src/math/` 搬空后没有未登记目录，规则已删。
- **每个目录加 barrel `index.ts`**：多一层间接；仓库之前也删过 richText 的 barrel
  （`0ed1a3a`）。

## 经验

- **目录级环在文件级 import 图上看不出来**。`katex ↔ kernel`、`renderer 的 observer ↔
scheduler` 都是"分成目录后才出现"的环；按目录切之前要先按目录算一遍边。
- **按行数切会切出两种改动理由**。`insert.ts` 里"按钮放在哪"和"什么时候取消插入模式"
  没有任何共同改动场景，这才是它该被切开的理由。
- **切分脚本按函数边界切要认"列 0 的 `}`"**：返回类型里带对象字面量
  （`): { annotation; content } | undefined {`）时，花括号配平会提前结束函数，切出来的文件
  语法仍是"完整的类型 + 半个函数"，只有 tsc 能发现。
- **等价核对要看声明集合**：对比拆分前后每个顶层声明的名字，能证明"只搬不改"；`tsc` 只能
  证明语法与引用正确。

验证：拆分后 `tsc --noEmit`、`prettier --check .`、`eslint .`、
`test:rich-text`（19 项）、`test:layers`（43 文件 / 188 边 / 0 环 / 0 违规）通过；
顶层声明集合 225 → 226（只多出 `setReaderInitializer`），无丢失、无重名。
`npm run build` 无法在沙箱执行（swc 要在用户目录写缓存），已在本地跑通。
