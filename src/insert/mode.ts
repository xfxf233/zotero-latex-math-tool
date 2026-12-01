/**
 * 数学插入模式：激活/取消、监视阅读器原生工具状态、接管 PDF 点击，以及 Zotero
 * 原生文本工具抢先建出标注时的兜底捕获。
 *
 * 落笔后用编辑器收集公式，再交给 annotations/write 写成标注。
 */

import { getString } from "../utils/locale";
import {
  getAnnotationFontSize,
  getAnnotationManager,
  parseAnnotationMath,
} from "../annotations/read";
import {
  createAnnotationWithManager,
  updateManagerAnnotation,
} from "../annotations/write";
import {
  getPreferredAnnotationColor,
  normalizeAnnotationColor,
} from "../annotations/colors";
import { MATH_BASE_FONT_SIZE } from "../kernel/constants";
import { openEditorInDocument } from "../edit/dialog";
import { getClickLocationFromDocument } from "../pdf/geometry";
import { collectReaderDocuments } from "../pdf/docs";
import { logReaderInitError } from "../kernel/initCancelled";
import { scheduleRender } from "../render/renderer";
import { state } from "../kernel/state";
import type { AnnotationManager } from "../kernel/types";
import { ensureReaderReady } from "./bridge";
import { setToolbarButtonsActive } from "./buttons";
export async function activateNativeTextInsertMode(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
): Promise<void> {
  await reader._waitForReader?.();
  const manager = getAnnotationManager(reader);
  if (!manager?.addAnnotation) {
    throw new Error("Reader annotation manager is not available");
  }

  cancelMathInsertMode(reader);
  state.nativeTextInsertReaders.add(reader);
  setToolbarButtonsActive(reader, true);
  setNativeTool(reader, { type: "pointer" });
  installDirectPDFClickHandlers(reader, manager);
  startToolMonitor(reader);

  ensureReaderReady(reader).catch((error) =>
    logReaderInitError(
      "Unable to initialize renderer after text tool activation",
      error,
    ),
  );
}

export function cancelMathInsertMode(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
  options?: { preserveNativeTool?: boolean },
): void {
  stopToolMonitor(reader);
  for (const cleanup of state.directInsertCleanups.get(reader) ?? []) {
    cleanup();
  }
  state.directInsertCleanups.delete(reader);

  if (!state.nativeTextInsertReaders.has(reader)) {
    setToolbarButtonsActive(reader, false);
    return;
  }

  state.nativeTextInsertReaders.delete(reader);
  setToolbarButtonsActive(reader, false);
  // When the user switched to another native tool on their own, keep their
  // selection instead of forcing the pointer tool back.
  if (!options?.preserveNativeTool) {
    setNativeTool(reader, { type: "pointer" });
  }
}

/**
 * While math insert mode is armed the reader's native tool is kept at
 * `pointer`. If the user picks another tool (toolbar click missed by the
 * document listeners, keyboard shortcut, context menu, …) `_state.tool`
 * changes and math mode must be abandoned so a later PDF click doesn't open
 * the LaTeX editor. Runs only while math mode is active, so it is off the
 * render path entirely.
 *
 * The first tick captures the settled tool state as the baseline instead of
 * assuming `pointer`: if Zotero's `setTool` does not synchronise `_state.tool`
 * the moment math mode arms, comparing against a hard-coded `pointer` would
 * cancel math mode immediately and break insertion. Only a *change* away from
 * the baseline counts as the user switching tools.
 */
function startToolMonitor(reader: _ZoteroTypes.ReaderInstance<"pdf">): void {
  stopToolMonitor(reader);
  const runtime = state.runtimes.get(reader);
  if (!runtime || runtime.disposed) {
    return;
  }
  let baseline: string | undefined;
  let deviationTicks = 0;
  runtime.toolMonitorTimer = runtime.win.setInterval(() => {
    if (runtime.disposed || !state.nativeTextInsertReaders.has(reader)) {
      stopToolMonitor(reader);
      return;
    }
    const current = getCurrentToolType(reader);
    if (baseline === undefined) {
      baseline = current;
      state.mathModeBaselineTools.set(reader, current);
      return;
    }
    // Require two consecutive deviated ticks (~400ms) before cancelling:
    // Zotero can transiently reset the tool (e.g. while an annotation editor
    // initialises) and a single tick would cancel math mode for no reason.
    if (current !== baseline) {
      deviationTicks += 1;
      if (deviationTicks >= 2) {
        cancelMathInsertMode(reader, { preserveNativeTool: true });
      }
    } else {
      deviationTicks = 0;
    }
  }, 200);
}

function stopToolMonitor(reader: _ZoteroTypes.ReaderInstance<"pdf">): void {
  state.mathModeBaselineTools.delete(reader);
  const runtime = state.runtimes.get(reader);
  if (!runtime || runtime.toolMonitorTimer === undefined) {
    return;
  }
  runtime.win.clearInterval(runtime.toolMonitorTimer);
  runtime.toolMonitorTimer = undefined;
}

function getCurrentToolType(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
): string | undefined {
  const internalReader = (reader as any)._internalReader as any;
  return internalReader?._state?.tool?.type;
}

function installDirectPDFClickHandlers(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
  manager: AnnotationManager,
): void {
  const docs = collectReaderDocuments(reader).filter((doc) =>
    doc.querySelector(".page"),
  );
  if (!docs.length) {
    throw new Error("Unable to find PDF page document");
  }
  const cleanups: Array<() => void> = [];
  let handled = false;

  const handler = (event: Event) => {
    if (handled || !state.nativeTextInsertReaders.has(reader)) {
      return;
    }

    // If the user has already switched to another native annotation tool,
    // abandon the pending math insert and let that tool handle this click
    // instead of opening the LaTeX editor. This closes the race window where
    // the tool-monitor tick hasn't fired yet. The baseline is undefined until
    // the monitor's first tick, in which case we skip the check rather than
    // risk cancelling on a tool state that has not settled yet.
    const baseline = state.mathModeBaselineTools.get(reader);
    if (baseline !== undefined && getCurrentToolType(reader) !== baseline) {
      cancelMathInsertMode(reader, { preserveNativeTool: true });
      return;
    }

    const mouseEvent = event as MouseEvent;
    const doc = (event.currentTarget as Document | null) ?? undefined;
    if (!doc) {
      return;
    }

    const location = getClickLocationFromDocument(reader, doc, mouseEvent);
    if (!location) {
      return;
    }

    handled = true;
    event.preventDefault();
    event.stopPropagation();
    cancelMathInsertMode(reader);

    void openEditorInDocument(state.readerDocs.get(reader) ?? doc, {
      initialSource: "",
      isNew: true,
      baseFontSize: MATH_BASE_FONT_SIZE,
      initialColor: getPreferredAnnotationColor(),
      applyInitialColorOnSave: true,
      title: getString("math-editor-insert-title"),
      onSave: async (source, renderedSize, color) => {
        await createAnnotationWithManager(
          reader,
          manager,
          location,
          source,
          doc,
          MATH_BASE_FONT_SIZE,
          renderedSize,
          color,
        );
        ensureReaderReady(reader)
          .then((runtime) => scheduleRender(runtime.reader, true))
          .catch((error) =>
            logReaderInitError(
              "Unable to refresh rendered math annotation",
              error,
            ),
          );
      },
    });
  };

  for (const doc of docs) {
    doc.addEventListener("pointerup", handler, true);
    doc.addEventListener("click", handler, true);
    cleanups.push(() => {
      doc.removeEventListener("pointerup", handler, true);
      doc.removeEventListener("click", handler, true);
    });
  }

  state.directInsertCleanups.set(reader, cleanups);
}

export function captureNativeTextAnnotation(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
  annotation?: _ZoteroTypes.Reader.Annotation | null,
): boolean {
  if (
    !annotation ||
    annotation.type !== "text" ||
    !state.nativeTextInsertReaders.has(reader) ||
    parseAnnotationMath(annotation)
  ) {
    return false;
  }

  state.nativeTextInsertReaders.delete(reader);
  stopToolMonitor(reader);
  setToolbarButtonsActive(reader, false);
  setNativeTool(reader, { type: "pointer" });
  void completeNativeMathAnnotation(reader, annotation);
  return true;
}

async function completeNativeMathAnnotation(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
  annotation: _ZoteroTypes.Reader.Annotation,
): Promise<void> {
  const doc = state.readerDocs.get(reader) ?? reader._iframeWindow?.document;
  if (!doc) {
    return;
  }

  const baseFontSize = getAnnotationFontSize(annotation);
  await openEditorInDocument(doc, {
    initialSource: "",
    isNew: true,
    baseFontSize,
    // 这条兜底路径下标注已由 Zotero 创建，尊重它当前的颜色（通常来自
    // Zotero 自己的标注调色板）；只有颜色缺失时才用上次记住的颜色。
    initialColor:
      normalizeAnnotationColor(annotation.color) ??
      getPreferredAnnotationColor(),
    title: getString("math-editor-insert-title"),
    onSave: async (source, renderedSize, color) => {
      await updateManagerAnnotation(
        reader,
        annotation,
        source,
        doc,
        baseFontSize,
        renderedSize,
        color,
      );
      ensureReaderReady(reader)
        .then((runtime) => {
          scheduleRender(runtime.reader, true);
        })
        .catch((error) =>
          logReaderInitError(
            "Unable to refresh rendered math annotation",
            error,
          ),
        );
    },
  });
}

function setNativeTool(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
  tool: { type: string; color?: string },
): void {
  const internalReader = reader._internalReader as any;
  // Always write `_state.tool` directly: if `internalReader.setTool` exists
  // but does not synchronise `_state.tool`, the previously-selected native
  // tool would keep its toolbar highlight and math mode would look like it is
  // selected alongside the native tool. Setting the source of truth up front
  // guarantees the state; the method calls below still give Zotero's own
  // plumbing a chance to propagate the change to the toolbar/views.
  if (internalReader?._state) {
    internalReader._state.tool = tool;
  }
  if (typeof internalReader?.setTool === "function") {
    internalReader.setTool(tool);
  }
  const primaryView = internalReader?._primaryView as any;
  if (typeof primaryView?.setTool === "function") {
    primaryView.setTool(tool);
  }
}
