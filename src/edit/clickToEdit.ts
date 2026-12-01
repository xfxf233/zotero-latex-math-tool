/**
 * 渲染结果上的点击与编辑：第一次点击选中标注，再点一下打开编辑器。
 *
 * 安装方（render/renderer）把 `onSaved` 传进来，保存后由它重新渲染；本模块不 import
 * `render/`，依赖方向保持 render → edit。
 */

import type { MathContent } from "../richText/parse";
import { getString } from "../utils/locale";
import {
  getAnnotationFontSize,
  getAnnotationLayoutWidth,
  getMathAnnotations,
  getPDFPosition,
  parseAnnotationMath,
} from "../annotations/read";
import { updateManagerAnnotationByID } from "../annotations/write";
import {
  getPreferredAnnotationColor,
  normalizeAnnotationColor,
} from "../annotations/colors";
import {
  CLICK_DRAG_THRESHOLD_PX,
  EDITOR_FRAME_CLASS,
} from "../kernel/constants";
import { getEditorSource } from "./save";
import { openEditorInDocument } from "./dialog";
import { logError } from "../kernel/log";
import { cloneValueIntoRealm } from "../kernel/realm";
import { state } from "../kernel/state";
import type { ReaderRuntime } from "../kernel/types";
import {
  getPageIndex,
  getPDFViewport,
  getPDFViewportFromWindow,
  getViewportPoint,
  getViewportRect,
} from "../pdf/geometry";
export function installRenderedFormulaDblClickHandler(
  runtime: ReaderRuntime,
  doc: Document,
  onSaved: () => void,
): void {
  // 选中状态下"再点一下"的编辑意图。pointerdown 时判定并只做标记，不拦截
  // 不弹：按下先不动，允许原生拖动注释框。pointerup 时若指针移动超过阈值
  // 视为拖动，撤销编辑意图（拖过松手不弹编辑器）；未拖动的松手才由
  // clickHandler 打开 LaTeX 编辑器。
  let pendingEdit = false;
  let downX = 0;
  let downY = 0;

  // 返回 true 表示事件落在"我们管理的阅读器表面"（而不是我们自己的
  // modal / 编辑器 iframe）。只有阅读器表面的点击才驱动选中与编辑。
  const isReaderSurfaceTarget = (event: Event): boolean => {
    const target = (event as MouseEvent).target as Element | null;
    return Boolean(
      target &&
      !target.closest(".zotero-latex-math-modal") &&
      !target.closest(`.${EDITOR_FRAME_CLASS}`),
    );
  };

  const openEditor = (
    event: Event,
    match: {
      annotation: _ZoteroTypes.Reader.Annotation;
      content: MathContent;
    },
  ) => {
    event.preventDefault();
    event.stopPropagation();
    (
      event as Event & { stopImmediatePropagation?: () => void }
    ).stopImmediatePropagation?.();
    const baseFontSize = getAnnotationFontSize(match.annotation);
    void openEditorInDocument(getEditorDocument(runtime), {
      initialSource: getEditorSource(match.annotation, match.content),
      isNew: false,
      baseFontSize,
      layoutWidth: getAnnotationLayoutWidth(match.annotation),
      // 编辑已有标注时从它当前的颜色开始，不拿记忆色覆盖。
      initialColor:
        normalizeAnnotationColor(match.annotation.color) ??
        getPreferredAnnotationColor(),
      title: getString("math-editor-edit-title"),
      onSave: async (source, renderedSize, color) => {
        await updateManagerAnnotationByID(
          runtime.reader,
          match.annotation.id,
          source,
          doc,
          baseFontSize,
          renderedSize,
          color,
        );
        onSaved();
      },
    });
  };

  // 捕获阶段先于原生处理，读到的选中状态是"本次点击之前"留下的，
  // 从而区分第一次点击（仅选中）和"再点一下已选中公式"（待编辑）。
  const pointerDownHandler = (event: Event) => {
    pendingEdit = false;
    if (!isReaderSurfaceTarget(event)) {
      return;
    }
    const match = findMathAnnotationAtPoint(runtime, doc, event as MouseEvent);
    if (!match) {
      return;
    }
    if (!isAnnotationSelected(runtime.reader, match.annotation.id)) {
      return;
    }
    pendingEdit = true;
    downX = (event as MouseEvent).clientX;
    downY = (event as MouseEvent).clientY;
  };

  // 指针一旦移动超过阈值，视为拖动，撤销编辑意图。
  const pointerUpHandler = (event: Event) => {
    if (!pendingEdit) {
      return;
    }
    const mouseEvent = event as MouseEvent;
    const dx = mouseEvent.clientX - downX;
    const dy = mouseEvent.clientY - downY;
    if (dx * dx + dy * dy > CLICK_DRAG_THRESHOLD_PX * CLICK_DRAG_THRESHOLD_PX) {
      pendingEdit = false;
    }
  };

  const clickHandler = (event: Event) => {
    if (!isReaderSurfaceTarget(event)) {
      return;
    }
    const match = findMathAnnotationAtPoint(runtime, doc, event as MouseEvent);
    if (!match) {
      return;
    }
    if (!pendingEdit) {
      selectAnnotation(runtime.reader, match.annotation.id);
      return;
    }
    // 无拖动的松手 → 打开 LaTeX 编辑器，并拦截本次点击，避免原生进入
    // 隐藏原文的文本编辑态。
    pendingEdit = false;
    event.preventDefault();
    event.stopPropagation();
    (
      event as Event & { stopImmediatePropagation?: () => void }
    ).stopImmediatePropagation?.();
    openEditor(event, match);
  };

  // 双击事件只做拦截，防止原生双击进入隐藏原文的文本编辑态；
  // 弹编辑器已由上面的 click 处理，避免重复打开。
  const dblClickHandler = (event: Event) => {
    if (!isReaderSurfaceTarget(event)) {
      return;
    }
    if (!findMathAnnotationAtPoint(runtime, doc, event as MouseEvent)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    (
      event as Event & { stopImmediatePropagation?: () => void }
    ).stopImmediatePropagation?.();
  };

  doc.addEventListener("pointerdown", pointerDownHandler, true);
  doc.addEventListener("pointerup", pointerUpHandler, true);
  doc.addEventListener("click", clickHandler, true);
  doc.addEventListener("dblclick", dblClickHandler, true);
  runtime.documentCleanups.push(() => {
    doc.removeEventListener("pointerdown", pointerDownHandler, true);
    doc.removeEventListener("pointerup", pointerUpHandler, true);
    doc.removeEventListener("click", clickHandler, true);
    doc.removeEventListener("dblclick", dblClickHandler, true);
  });
}

function selectAnnotation(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
  annotationID: string,
): void {
  const internalReader = reader._internalReader as any;
  const ids = cloneValueIntoRealm([annotationID], internalReader);

  if (internalReader?._state) {
    internalReader._state.selectedAnnotationIDs = ids;
  }

  for (const view of [
    internalReader?._primaryView,
    internalReader?._secondaryView,
    internalReader?._lastView,
  ] as any[]) {
    if (typeof view?.setSelectedAnnotationIDs === "function") {
      try {
        view.setSelectedAnnotationIDs(cloneValueIntoRealm(ids, view));
      } catch (error) {
        logError("Unable to select math annotation in reader view", error);
      }
    }
  }
}

function isAnnotationSelected(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
  annotationID: string,
): boolean {
  const internalReader = reader._internalReader as any;
  const ids = internalReader?._state?.selectedAnnotationIDs;
  if (!Array.isArray(ids)) {
    return false;
  }
  return ids.includes(annotationID);
}

function getEditorDocument(runtime: ReaderRuntime): Document {
  return (
    state.readerDocs.get(runtime.reader) ??
    runtime.reader._window?.document ??
    runtime.doc
  );
}

function findMathAnnotationAtPoint(
  runtime: ReaderRuntime,
  doc: Document,
  event: MouseEvent,
):
  | {
      annotation: _ZoteroTypes.Reader.Annotation;
      content: MathContent;
    }
  | undefined {
  const target = event.target as Element | null;
  const page =
    (target?.closest(".page") as HTMLElement | null) ??
    (doc
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest(".page") as HTMLElement | null);
  if (!page) {
    return undefined;
  }

  const pageIndex = getPageIndex(doc, page);
  const viewport =
    getPDFViewportFromWindow(doc.defaultView, pageIndex) ??
    getPDFViewport(runtime, pageIndex);
  const point = getViewportPoint(page, event.clientX, event.clientY, viewport);
  const x = point.x;
  const y = point.y;
  const tolerance = 8;

  for (const annotation of getMathAnnotations(runtime.reader)) {
    const position = getPDFPosition(annotation);
    const content = parseAnnotationMath(annotation);
    const rect = position?.rects?.[0];
    if (!position || !content || !rect || position.pageIndex !== pageIndex) {
      continue;
    }

    const viewportRect = getViewportRect(runtime, doc, pageIndex, rect);
    if (!viewportRect) {
      continue;
    }

    if (
      x >= viewportRect.left - tolerance &&
      x <= viewportRect.left + viewportRect.width + tolerance &&
      y >= viewportRect.top - tolerance &&
      y <= viewportRect.top + viewportRect.height + tolerance
    ) {
      return { annotation, content };
    }
  }

  return undefined;
}
