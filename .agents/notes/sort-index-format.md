---
status: proposed
proposed: 2026-12
---

# 标注 sortIndex 与 Zotero 原生格式不一致

## 问题

新建数学标注时插件自己拼 `sortIndex`（`src/math/geometry.ts` 的 `createSortIndex`）：
`页面|y|x`，三段分别补到 5/6/5 位。Zotero 原生 `getSortIndex` 用的是
`页面|字符偏移|top`：字符偏移是该页 text layer 里离 rect 最近的字符下标，top 是
`页高 - rect[3]`（Zotero 10.0.8 `resource/reader/reader.js`，`(源码)`）。

页字段、分隔符和补零宽度一致，但后两段语义不同：插件按 `y`（视觉纵向位置）排，原生按
`offset`（阅读顺序）排；`x` / `top` 只是各自的次级键。插件创建路径只用到点击 rect，
没有接 pdf.js 的 chars/offset 计算，所以用了可得的 y/x `(推断)`。

`sortIndex` 是标注的持久排序键：Zotero 的标注查询按它排序
（`chrome/content/zotero/xpcom/data/items.js` 的
`ORDER BY parentItemID, sortIndex`），reader 的 `setAnnotations` 也按字符串比较
（`(源码)`）。同一页里插件公式和原生文字标注混排时，两套键没有可比性，侧栏/标注列表
顺序可能和视觉顺序不一致 `(推断)`。插件自己的渲染不用 sortIndex（overlay 用
position），不影响公式显示。

还有一个次要现象：拖边框/缩放时 Zotero 的 resize 路径会用原生 `getSortIndex` 重算
sortIndex 并随 update 写回（`resource/reader/reader.js`，`(源码)`）；插件自己的编辑
保存不重算。所以一条新建的公式标注只要被拖过一次，sortIndex 就从 `页面|y|x` 变成
原生格式；没拖过的仍是插件格式。同一条标注的排序键会随操作换格式。

## 方案

先真机确认顺序是否真的不可接受（dev 构建的 `render diagnostics` 会打印前几条数学标注的
sortIndex / pageLabel，见 `src/math/diagnostics.ts`），再决定：

1. **借 view 的 `getAnnotationMeta(position)`（优先验证）**：Zotero 10 的 PDF view 有
   `getAnnotationMeta(position)`，内部就是原生 `getSortIndex` 和 `_getPageLabel`，
   返回 `{ sortIndex, pageLabel }`（`(源码)`）。在 rect 定稿后调用
   `_primaryView.getAnnotationMeta(position)`（遍历 primary/secondary/last，找到有
   `_pdfPages[pageIndex]` 的 view），拿原生 sortIndex；方法不存在或返回空时退回现有
   `createSortIndex`。改动集中在 `geometry.ts` / `annotations.ts`，不复制 Zotero 逻辑。
2. **自己按 chars 算**：读 `_pdfPages[pageIndex].chars`，复刻 `getClosestOffset` 和
   `top`。可控，但重复 Zotero 的内部算法，还要处理 `_ensureBasicPageData` 的异步加载。
3. **接受现状**：只在插件标注内部按 y/x 排序；因为侧栏会混原生标注，顺序问题仍在。
   如果真机看下来不别扭，可以不改，只保留本 note。

选 1 时注意：`getAnnotationMeta` 也会返回 pageLabel（`(源码)`）；pageLabel 读取是另一个
主题，真要动另开/并入相关 note，别在这篇里混做。

## 风险

- `_primaryView.getAnnotationMeta` 和 `_pdfPages` 都是内部 API；Zotero 9 是否同形要
  真机/源码确认，必须 feature detect + fallback。
- 页面数据还没加载时 `_pdfPages[pageIndex].chars` 为空，原生 offset/top 会退化成 0；
  排序仍合法但同页精度差。必要时先确保 page data 再算，或退回 y/x。
- 三段宽度/补零/`|` 分隔必须保持 5/6/5，否则字符串排序会错位。
- 只影响新建标注；已有标注不做批量迁移（避免启动时写标注库）。已存在的 `页面|y|x`
  会一直保留，直到被拖动/重算。
- 不要在渲染热路径算 sortIndex；只在创建标注时算一次。

## 验收

- 真机同页混排（页顶/页中/页底的原生文字标注 + 公式标注）侧栏顺序与视觉/阅读顺序一致。
- 新建公式的 sortIndex 第二段是字符偏移、第三段是 top，和同页原生标注同格式。
- 拖边框/缩放后再拖动，sortIndex 保持原生格式（不再来回切换）。
- 页面数据未就绪、或 `getAnnotationMeta` 不存在时创建标注不报错，退回旧格式。
- 渲染热路径无新增开销；已有标注（不操作时）不被写回。
