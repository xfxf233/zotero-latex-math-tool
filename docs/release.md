# 发布流程

发版 = 本地跑一条命令，其余由 CI 完成。`npm run release` 生成版本提交与 tag 并推送；tag 触发
[Release 工作流](../.github/workflows/release.yml)，按 [package.json](../package.json) 的 `version`
构建 xpi、创建 GitHub Release、刷新自动更新清单。命令带版本号与 `-y` 时全程零交互，脚本与 agent
可直接执行。这篇按发版顺序写：定版本号 → 发版前检查 → 执行发版 → 核对。

## 发版步骤

### 1. 定版本号

按上一个 tag 以来的提交性质定，与改动大小无关：

```bash
git log --oneline v{上一个版本}..HEAD
```

- 有用户可见的新能力 → minor（0.2.x → 0.3.0）。
- 只有修复、重构、依赖升级、文档 → patch（0.2.1 → 0.2.2）。
- 内部重构、删依赖，量再大也是 patch。

### 2. 发版前检查

```bash
git pull                     # 发版命令只 push、不 pull，落后远端时 push 被拒
git status --short           # 输出应为空；发版提交只含 package.json 与 package-lock.json，其余改动留在工作区
npm run build                # 发版命令不含构建，构建问题要在推送前暴露（tag 不可复用）
npm run lint:check           # CI 的 lint 与 release 相互独立，需在本地把关
npm run test:rich-text       # 命令详见 [testing.md](testing.md#命令)
```

push 被拒时，commit 与 tag 已生成，按此回退后重新发版：

```bash
git tag -d v{version}        # 删本地 tag
git reset --hard HEAD~1      # 撤销 bump 提交
```

### 3. 执行发版

```bash
npm run release -- patch -y  # 或 minor / 具体版本号，如 0.3.0
```

命令依次完成：

1. 改 `package.json` 与 `package-lock.json` 的 `version`。
2. 提交 `chore(publish): release v{version}`。
3. 打 tag `v{version}`。
4. `git push` 与 `git push --tags`，CI 随之启动。

版本类型是位置参数（`--release patch` 这种选项写法会报错）。省略版本号会弹出版本选择菜单，
省略 `-y` 会多一步 `Bump?` 确认，两个交互都发生在任何本地改动之前。

## tag 推送后 CI 做什么

1. `npm run build`，产出 `zotero-latex-math-tool.xpi`（版本号来自 `version`，文件名来自 addon 名）。
2. 创建 release `v{version}`，正文按「上一个 tag..本 tag」的提交自动生成，按 conventional commit
   类型分组（🚀 Enhancements、🩹 Fixes、💅 Refactors、📖 Documentation、🏡 Chore、❤️ Contributors 等）。
   发版命令的 bump 提交被过滤，正文里没有 bump 记录；手工式 `chore: bump version to x` 提交会留在
   🏡 Chore 组（v0.2.1、v0.2.2 即是）。
3. 上传 xpi。
4. 刷新 tag `release` 的 Release Manifest release（`releases/download/release/update.json` 即来自
   这里）：重写清单文件并更新正文，正文记录本次刷到的版本。正式版刷新 `update.json` 与
   `update-beta.json`，预发布版（版本含 `-`）只刷新 `update-beta.json`，`update.json` 维持最近一次
   正式版的内容。这个 release 是插件自动更新检查的数据源，保留它。

版本号唯一来源是 `version`：release 名（`Release v{version}`）、xpi 下载链接、清单内容都由它生成；
[addon/manifest.json](../addon/manifest.json) 里的版本是构建时注入的占位符。tag 名只是触发器，
`npm run release` 打的 tag 与 version 天然一致；手工打 tag 时保持 `tag = v{version}`，不一致时 CI
按 version 查找 release，该 release 已带上 xpi 时就跳过上传，tag 等于白推。

需要补充 release 正文时：

```bash
gh release view v{version} --json body --jq .body   # 取原文
gh release edit v{version} --notes-file <file>      # 写回
```

## 核对

1. Actions 的 `Release` 工作流绿。
2. release `v{version}` 页面有 `zotero-latex-math-tool.xpi`。
3. `releases/download/release/update.json` 里的版本是新版本。
4. 构建日志出现两次属预期：工作流 build 步一次，release 命令内自动补的 `npm run build` 一次。

## 依据

- 触发与步骤顺序：`.github/workflows/release.yml`、上游 `release-plugin.yml`（build 输入先于
  release 输入执行）。
- lint 与 release 独立：`.github/workflows/ci.yml`（只在 main 推送与 PR 时触发）。
- 版本来源、`updateURL`：`package.json`、`zotero-plugin.config.ts`。
- 发版命令行为、提交与 push 顺序、release 正文生成与过滤、`update*.json` 刷新：
  `zotero-plugin-scaffold@0.9.4` 与 `bumpp@12.3.0` 的 dist 源码。
- v0.2.1、v0.2.2 正文含 🏡 Chore 版 bump 记录：GitHub releases 实况。
