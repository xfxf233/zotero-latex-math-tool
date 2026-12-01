/**
 * 编辑器里的源码读写：打开时显示什么、保存前怎么规范化。
 *
 * 取消编辑不会写回，所以 legacy 迁移与补 `$$` 都只在这里发生。
 */

import { legacyToRichSource } from "../richText/layout";
import { parseMathContent } from "../richText/parse";
import type { MathContent } from "../richText/parse";
import { getMathContent } from "../annotations/read";

export function getEditorSource(
  annotation: _ZoteroTypes.Reader.Annotation,
  content: MathContent,
): string {
  if (content.kind === "rich") {
    return getMathContent(annotation);
  }
  return legacyToRichSource(content);
}

/**
 * 新建时解析不出公式的整段内容按块级公式处理（Σ 仍是公式入口）；
 * 编辑已有标注则按原样保存，删掉 `$` 就是有意变成普通文本。
 */
export function normalizeEditorSource(source: string, isNew: boolean): string {
  if (!source || !isNew) {
    return source;
  }
  return parseMathContent(source) ? source : `$$\n${source}\n$$`;
}
