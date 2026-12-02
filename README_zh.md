# Zotero LaTeX Math Tool

[![Using Zotero Plugin Template](https://img.shields.io/badge/Using-Zotero%20Plugin%20Template-blue?style=flat-square&logo=github)](https://github.com/windingwind/zotero-plugin-template)
[![Zotero Plugins grade](https://zoteroplugins.org/badge/zotero-latex-math-tool.svg)](https://zoteroplugins.org/p/zotero-latex-math-tool)

[English](README.md)

这是一个适用于 Zotero 的轻量公式插件，可以把公式直接标注在 PDF 页面上，方便直观地看到自己对原文的思考理解。

它会在 PDF 阅读器工具栏中添加公式按钮，并使用 KaTeX 把自由文本标注渲染到 PDF 注释层。标注里可以混写普通文本和 `$...$` 行内公式、`$$...$$` 块级公式。插件创建的标注带有 `mathtool` tag；没有该 tag 也没有旧前缀的 Zotero 原生文本标注不会被修改。

## 使用方法

1. 在 Zotero 中打开一个 PDF 附件。
2. 点击工具栏中的 `Σ` 按钮。

![toolbar](assets/toolbar.png)

3. 点击 PDF 页面中需要插入内容的位置。
4. 直接输入文本；行内公式用 `$...$`，块级公式用 `$$...$$`，字面量美元符号用 `\$`。如果整段内容解析不出公式，会视整段内容为一个块级公式进行插入。若要输入纯文本，请用 Zotero 原生文本工具。插件创建的标注可用 `mathtool` tag 筛选；旧前缀标注在编辑保存后仍含公式时会补上 tag。注意，本插件不支持完整的 markdown 语法，仅对公式进行渲染。想要大段的 md 说明，建议使用 Zotero 的笔记功能。

![input_zh](assets/input_zh.png)

5. 保存前可以选择 Zotero 自带的标注颜色（黄、红、绿、蓝、紫、品红、橙、灰、黑）；插件会记住最后一次选择的颜色，之后插入新公式默认使用它。
6. 点击“插入”/“保存”。

![effect_zh](assets/effect_zh.png)

7. 以后双击渲染后的标注可再次编辑。

旧的 `[[math:display]]` / `[[math:inline]]` 标注仍然可用，编辑保存时会迁移成新语法。源码存放在标注的 `comment` 字段里，按 Zotero 原生方式同步；没装插件的设备会看到原始源码。

## 安装方式

下载 [Releases](https://github.com/xfxf233/zotero-latex-math-tool/releases) 最新版本的 xpi 文件，在 zotero 的工具 - 插件里点击齿轮按钮，选择 `Install Plugin From File`，载入下载好的 xpi 文件即可。

## 开发

```bash
npm install
npm run build
```

构建生成的 `.xpi` 位于 `.scaffold/build` 目录。

## 兼容性

插件当前支持 Zotero 9–10.x：

```json
"strict_min_version": "9.0",
"strict_max_version": "10.*"
```

Zotero 11 不在 `strict_max_version` 内；Zotero 7 和 8 可能也能用，但没有经过测试。若想尝试范围外的版本，可以修改 addon/manifest.json 中对应的版本字段，然后重新打包生成 xpi 文件。

## 感谢

- [Zotero 社区](https://www.zotero.org/)
- [L站](https://linux.do/)
