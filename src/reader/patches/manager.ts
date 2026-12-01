/**
 * 包装 AnnotationManager 的标注增改入口（`addAnnotation` / `updateAnnotations` /
 * `setAnnotations` / 旧版 `_save`），并在 update 后重新判断是否需要渲染、
 * 清理残留隐藏。
 */

import {
  getAnnotationFontSize,
  getAnnotationManager,
  getManagerAnnotations,
  getMathContent,
  getPDFPosition,
  hasMathAnnotation,
  invalidateMathAnnotationCache,
  parseAnnotationMath,
  resolveAnnotationsById,
} from "../../annotations/read";
import { ensureAnnotationMetadata } from "../../annotations/write";
import { getDocZoom } from "../../pdf/geometry";
import { hasStaleRawHiddenControls } from "../../render/hiding";
import { captureNativeTextAnnotation } from "../../insert/mode";
import { logError } from "../../kernel/log";
import { measureRichSource } from "../../pdf/measure";
import { cloneIntoManagerRealm } from "../../kernel/realm";
import { scheduleRender } from "../../render/renderer";
import { state } from "../../kernel/state";
import type { AnnotationManager } from "../../kernel/types";
import { patchViewAdjustTextAnnotationPosition } from "./view";
export function patchAnnotationManager(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
  manager: AnnotationManager,
): void {
  if (state.patchedManagers.has(manager)) {
    return;
  }

  const originalAddAnnotation = manager.addAnnotation.bind(manager);
  manager.addAnnotation = ((
    annotation: Parameters<typeof manager.addAnnotation>[0],
  ) => {
    if (!state.alive) {
      return originalAddAnnotation(annotation);
    }
    const created = originalAddAnnotation(annotation);
    invalidateMathAnnotationCache(reader);
    captureNativeTextAnnotation(reader, created);
    return created;
  }) as typeof manager.addAnnotation;

  const originalUpdateAnnotations = manager.updateAnnotations?.bind(manager);
  if (originalUpdateAnnotations) {
    manager.updateAnnotations = ((
      annotations: _ZoteroTypes.Reader.Annotation[],
    ) => {
      if (!state.alive) {
        return originalUpdateAnnotations(annotations);
      }
      if (__env__ === "development") {
        state.updateAnnotationsCalls.set(
          reader,
          (state.updateAnnotationsCalls.get(reader) ?? 0) + 1,
        );
      }
      for (const annotation of annotations) {
        captureNativeTextAnnotation(reader, annotation);
      }
      invalidateMathAnnotationCache(reader);
      // 拖动边框只改 rect，不会按渲染内容重排；在交给 Zotero 合并前把宽度
      // 变化后的高度补算好，避免一行内容留在两行高的框里。
      normalizeResizedMathAnnotationRects(reader, annotations);
      const result = originalUpdateAnnotations(annotations);
      // Zotero 的 updateAnnotations 入参可能是 partial（例如侧栏只传
      // { id, comment } 或 { id, tags }）。originalUpdateAnnotations 会把它们
      // 与已有标注合并写回 _annotations，所以判定/元数据必须读合并后的完整对象。
      ensureAnnotationMetadata(reader);
      const updatedAnnotations = resolveAnnotationsById(reader, annotations);
      if (hasMathAnnotation(updatedAnnotations)) {
        scheduleRender(reader, true);
      } else if (hasStaleRawHiddenControls(reader)) {
        // 数学标注被改成普通文本：残留隐藏类会遮住文本。标记并补一次渲染
        // 来清理（渲染完成即移除标记，日常热路径检查为 O(1)）。
        state.staleRawHiddenReaders.add(reader);
        scheduleRender(reader, true);
      }
      return result;
    }) as typeof manager.updateAnnotations;
  }

  const originalSetAnnotations = manager.setAnnotations?.bind(manager);
  if (originalSetAnnotations) {
    manager.setAnnotations = (async (
      annotations: _ZoteroTypes.Reader.Annotation[],
    ) => {
      if (!state.alive) {
        return originalSetAnnotations(annotations);
      }
      if (__env__ === "development") {
        state.setAnnotationsCalls.set(
          reader,
          (state.setAnnotationsCalls.get(reader) ?? 0) + 1,
        );
      }
      const result = await originalSetAnnotations(annotations);
      for (const annotation of manager._annotations ?? annotations) {
        captureNativeTextAnnotation(reader, annotation);
      }
      invalidateMathAnnotationCache(reader);
      ensureAnnotationMetadata(reader);
      if (hasMathAnnotation(manager._annotations ?? annotations)) {
        scheduleRender(reader, true);
      }
      return result;
    }) as typeof manager.setAnnotations;
  }

  const originalSave = manager._save?.bind(manager);
  if (originalSave) {
    manager._save = ((
      annotation: _ZoteroTypes.Reader.Annotation,
      instant?: boolean,
    ) => {
      if (!state.alive) {
        return originalSave(annotation, instant);
      }
      captureNativeTextAnnotation(reader, annotation);
      invalidateMathAnnotationCache(reader);
      const result = originalSave(annotation, instant);
      if (hasMathAnnotation([annotation])) {
        scheduleRender(reader, true);
      }
      return result;
    }) as typeof manager._save;
  }

  state.patchedManagers.add(manager);
  patchViewAdjustTextAnnotationPosition(reader);
}

/**
 * 用户拖动标注边框时，Zotero 只更新 rect 宽高，不会按渲染后的内容重排。
 * 宽度或字号变化（四角拖动会同时缩放字号）时按新宽度重新量高度并写回本次
 * update，避免一行内容仍占着两行高的框。只处理纯 position 更新（不带 comment）：
 * 插件自己的编辑保存已经量好尺寸，侧栏改正文走 comment 更新。
 */
function normalizeResizedMathAnnotationRects(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
  updates: readonly _ZoteroTypes.Reader.Annotation[],
): void {
  if (!updates.length) {
    return;
  }
  patchViewAdjustTextAnnotationPosition(reader);
  const doc = state.runtimes.get(reader)?.doc ?? state.readerDocs.get(reader);
  const manager = getAnnotationManager(reader);
  if (!doc || !manager) {
    return;
  }

  for (const update of updates) {
    if (!update.id || update.comment !== undefined) {
      continue;
    }
    const position = update.position as
      | { rects?: number[][]; fontSize?: unknown; rotation?: unknown }
      | undefined;
    const incomingRect = position?.rects?.[0];
    if (!incomingRect) {
      continue;
    }
    const existing =
      manager._getAnnotationByID?.(update.id) ??
      getManagerAnnotations(manager).find(
        (annotation) => annotation.id === update.id,
      );
    if (
      !existing ||
      existing.type !== "text" ||
      !parseAnnotationMath(existing)
    ) {
      continue;
    }
    const existingPosition = existing.position as
      { rotation?: unknown; fontSize?: unknown } | undefined;
    const rotation = Number(existingPosition?.rotation ?? 0);
    const incomingRotation = Number(position?.rotation);
    if (
      (Number.isFinite(rotation) && rotation % 360 !== 0) ||
      (Number.isFinite(incomingRotation) && incomingRotation % 360 !== 0)
    ) {
      continue;
    }
    const oldRect = getPDFPosition(existing)?.rects?.[0];
    if (!oldRect) {
      continue;
    }
    const oldWidth = Math.abs(oldRect[2] - oldRect[0]);
    const newWidth = Math.abs(incomingRect[2] - incomingRect[0]);
    const rawFontSize = Number(position?.fontSize);
    const fontSize =
      Number.isFinite(rawFontSize) && rawFontSize > 0
        ? rawFontSize
        : getAnnotationFontSize(existing);
    const fontSizeChanged =
      Math.abs(fontSize - getAnnotationFontSize(existing)) >= 0.01;
    if (
      !(newWidth > 0) ||
      (Math.abs(newWidth - oldWidth) < 0.5 && !fontSizeChanged)
    ) {
      continue;
    }

    const positionPageIndex = getPDFPosition(existing)?.pageIndex;
    const layoutScale =
      typeof positionPageIndex === "number"
        ? getDocZoom(doc, reader, positionPageIndex)
        : 1;
    const size = measureRichSource(doc, getMathContent(existing), fontSize, {
      width: newWidth,
      layoutScale,
    });
    if (!size) {
      continue;
    }
    const top = Math.min(incomingRect[1], incomingRect[3]);
    const bottom = top + size.height;
    if (Math.abs(bottom - Math.max(incomingRect[1], incomingRect[3])) < 0.5) {
      continue;
    }

    const nextRect = [
      Math.min(incomingRect[0], incomingRect[2]),
      top,
      Math.max(incomingRect[0], incomingRect[2]),
      bottom,
    ];
    try {
      (update as { position: unknown }).position = {
        ...(position ?? {}),
        rects: cloneIntoManagerRealm(manager, [
          nextRect.map((value) => Number(value)),
        ]),
      };
    } catch (error) {
      logError("Unable to normalize resized math annotation height", error);
    }
  }
}
