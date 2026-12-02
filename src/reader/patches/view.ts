/**
 * 接管 PDF view 的 `adjustTextAnnotationPosition`：拖动左右边框后按渲染内容返回
 * rect，并绕过 Zotero 对单行文本按源码回收宽度（上限 300pt）的规则。
 *
 * manager 持有的是调用时才读 view 方法的闭包，所以 patch view 生效（源码）。
 */

import {
  getAnnotationFontSize,
  getAnnotationManager,
  getManagerAnnotations,
  getMathContent,
  getPDFPosition,
  parseAnnotationMath,
} from "../../annotations/read";
import { getDocZoom } from "../../pdf/geometry";
import { logError } from "../../kernel/log";
import { measureRichSource } from "../../pdf/measure";
import { cloneIntoManagerRealm } from "../../kernel/realm";
import { state } from "../../kernel/state";
import type { AdjustablePDFView } from "../../kernel/types";
/**
 * Zotero 对"单行文本标注"拖动后会按源码文本重新量宽度，改 comment 时还会把
 * 宽度限制在 300pt；拖动后总是按源码重算高度。数学标注的源码（`$...$`）比
 * 渲染结果长得多，所以这里直接接管 resize 调用：
 * - 左右边拖动（宽度变了）：按新宽度 + 渲染内容算出高度，返回新的 rect，
 *   不让 Zotero 用源码高度（这一步在 view 内部完成，不依赖后续 update 包装）。
 * - 宽度没变：原样返回。文本标注只有左右边、四角和旋转手柄，没有上下边
 *   （Zotero 的命中判定只给 image 分配 `t` / `b`），所以这里只是拖动没改变
 *   宽度时的空操作保护，不存在"上下拖动保留高度"。
 * - 四角拖动不经过这里（resize 路径只对单轴拖动调这个方法），由
 *   updateAnnotations 包装里的 normalizeResizedMathAnnotationRects 补高度。
 * Zotero 改 comment 时那条带 `enableSingleLineMaxWidth` 的调用保持原生行为，
 * 原生文本标注也不受影响。
 */
export function patchViewAdjustTextAnnotationPosition(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
): void {
  const internalReader = (
    reader as unknown as {
      _internalReader?: {
        _primaryView?: AdjustablePDFView;
        _secondaryView?: AdjustablePDFView;
        _lastView?: AdjustablePDFView;
      };
    }
  )._internalReader;
  for (const view of [
    internalReader?._primaryView,
    internalReader?._secondaryView,
    internalReader?._lastView,
  ]) {
    patchSingleViewAdjustTextAnnotationPosition(reader, view);
  }
}

function patchSingleViewAdjustTextAnnotationPosition(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
  view: AdjustablePDFView | undefined,
): void {
  if (!view?.adjustTextAnnotationPosition) {
    return;
  }
  if (state.patchedViews.has(view)) {
    return;
  }
  const original = view.adjustTextAnnotationPosition.bind(view);
  view.adjustTextAnnotationPosition = (annotation, options) => {
    if (!state.alive) {
      return original(annotation, options);
    }
    try {
      const typed = annotation as _ZoteroTypes.Reader.Annotation;
      // `enableSingleLineMaxWidth` 是 Zotero 改 comment 时那条调用；保持原生
      // 行为，避免影响侧栏改正文。这里只接管拖动边框的 resize 调用。
      if (
        options?.enableSingleLineMaxWidth === true ||
        typed?.type !== "text" ||
        !parseAnnotationMath(typed)
      ) {
        return original(annotation, options);
      }
      const position = typed.position as
        | {
            rects?: number[][];
            rotation?: unknown;
            pageIndex?: unknown;
          }
        | undefined;
      const incomingRect = position?.rects?.[0];
      const rotation = Number(position?.rotation ?? 0);
      if (
        !incomingRect ||
        (Number.isFinite(rotation) && rotation % 360 !== 0)
      ) {
        return original(annotation, options);
      }

      const manager = getAnnotationManager(reader);
      const existing =
        manager?._getAnnotationByID?.(typed.id) ??
        getManagerAnnotations(manager).find((item) => item.id === typed.id);
      const oldRect = existing
        ? getPDFPosition(existing)?.rects?.[0]
        : undefined;
      const newWidth = Math.abs(incomingRect[2] - incomingRect[0]);
      const oldWidth = oldRect ? Math.abs(oldRect[2] - oldRect[0]) : Number.NaN;
      // 宽度没变（例如拖动后回到原宽）：没有需要按宽度重排的内容，原样返回，
      // 避免 Zotero 改用源码高度。
      if (Number.isFinite(oldWidth) && Math.abs(newWidth - oldWidth) < 0.5) {
        return typed.position;
      }

      const doc =
        state.runtimes.get(reader)?.doc ?? state.readerDocs.get(reader);
      const pageIndex = Number(position?.pageIndex);
      if (doc && newWidth > 0) {
        const layoutScale = Number.isFinite(pageIndex)
          ? getDocZoom(doc, reader, pageIndex)
          : 1;
        const size = measureRichSource(
          doc,
          getMathContent(typed),
          getAnnotationFontSize(typed),
          { width: newWidth, layoutScale },
        );
        if (size) {
          const left = Math.min(incomingRect[0], incomingRect[2]);
          const top = Math.min(incomingRect[1], incomingRect[3]);
          const right = Math.max(incomingRect[0], incomingRect[2]);
          const nextPosition = {
            ...(position ?? {}),
            rects: [[left, top, right, top + size.height]],
          };
          return manager
            ? cloneIntoManagerRealm(manager, nextPosition)
            : nextPosition;
        }
      }

      // 量不出来时至少保留拖动宽度，高度交给 updateAnnotations 包装兜底。
      return original(annotation, {
        ...(options ?? {}),
        adjustSingleLineWidth: false,
      });
    } catch (error) {
      logError("Unable to adjust math annotation position", error);
    }
    return original(annotation, options);
  };
  state.patchedViews.add(view);
}
