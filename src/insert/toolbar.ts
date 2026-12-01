/**
 * Σ 按钮的注入与定位：往 PDF 阅读器工具栏插按钮、跟随原生"添加文字"按钮重排，
 * 并登记工具栏文档上的监听。
 *
 * 点击后的插入逻辑在 insert/mode。
 */

import { getString } from "../utils/locale";
import { logToolbarPlacementDiagnostics } from "../dev/diagnostics";
import { logError, showError } from "../kernel/log";
import { logReaderInitError } from "../kernel/initCancelled";
import { state } from "../kernel/state";
import { injectToolbarStyles } from "../kernel/styles";
import { setReaderInitializer } from "./bridge";
import type { ReaderInitializer } from "./bridge";
import { getToolbarButtons, setToolbarButtonsActive } from "./buttons";
import { activateNativeTextInsertMode, cancelMathInsertMode } from "./mode";
import {
  findLastAnnotationToolButton,
  getButtonLabel,
  isFreeTextToolLabel,
} from "./labels";
/**
 * 注册 `renderToolbar` 监听：给每个 PDF reader 注入 Σ 按钮并触发渲染初始化。
 *
 * 由插件启动入口调用一次。`ensureReader` 通过参数传入，避免本模块与 reader/init 之间
 * 形成 import 环（初始化会 patch 管理器，patch 后又要回调 captureNativeTextAnnotation）。
 */
export function startToolbarIntegration(
  ensureReaderFn: ReaderInitializer,
): void {
  setReaderInitializer(ensureReaderFn);
  state.toolbarHandler = (event) => {
    if (event.reader.type !== "pdf") {
      return;
    }

    const reader = event.reader as _ZoteroTypes.ReaderInstance<"pdf">;
    appendToolbarButton(event, reader);
    ensureReaderFn(reader).catch((error) =>
      logReaderInitError("Unable to initialize reader", error),
    );
  };

  Zotero.Reader.registerEventListener(
    "renderToolbar",
    state.toolbarHandler,
    addon.data.config.addonID,
  );
}

/** 注销 `renderToolbar` 监听。插件 shutdown 时调用，保证工具栏不再回调已卸载状态。 */
export function stopToolbarIntegration(): void {
  if (state.toolbarHandler) {
    Zotero.Reader.unregisterEventListener(
      "renderToolbar",
      state.toolbarHandler,
    );
    state.toolbarHandler = undefined;
  }
}

function appendToolbarButton(
  event: _ZoteroTypes.Reader.EventParams<"renderToolbar">,
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
): void {
  state.readerDocs.set(reader, event.doc);
  injectToolbarStyles(event.doc);
  watchToolbarDocument(reader, event.doc);

  // `renderToolbar` can fire more than once per reader (toolbar re-renders);
  // reuse the existing button instead of stacking duplicates.
  const existing = event.doc.querySelector<HTMLButtonElement>(
    ".zotero-latex-math-toolbar-button",
  );
  if (existing?.isConnected) {
    getToolbarButtons(reader).add(existing);
    return;
  }

  const button = event.doc.createElement("button");
  button.type = "button";
  button.className = "toolbar-button zotero-latex-math-toolbar-button";
  button.title = getString("math-tool-insert-tooltip");
  button.setAttribute("aria-label", getString("math-tool-insert-tooltip"));
  button.setAttribute("aria-pressed", "false");
  button.textContent = "\u03a3";
  button.style.minWidth = "32px";
  button.style.fontSize = "18px";
  button.style.fontWeight = "700";
  button.addEventListener("click", async () => {
    // Toggle-off must win immediately: while math mode is armed, clicking Σ
    // again cancels it. The button is never disabled, so a rapid second click
    // cannot be swallowed by an in-flight activation.
    if (state.nativeTextInsertReaders.has(reader)) {
      cancelMathInsertMode(reader);
      return;
    }
    if (state.activatingReaders.has(reader)) {
      return;
    }
    state.activatingReaders.add(reader);
    try {
      setToolbarButtonsActive(reader, true);
      await activateNativeTextInsertMode(reader);
    } catch (error) {
      // 激活失败必须完整回滚：若激活中途抛错（如 PDF 页面文档尚未就绪、
      // 找不到 .page 元素），`nativeTextInsertReaders` 标志会残留，之后用户
      // 用原生"添加文字"工具时会被误判为数学插入而劫持弹编辑器。
      // `cancelMathInsertMode` 幂等，可安全重复调用。
      cancelMathInsertMode(reader);
      setToolbarButtonsActive(reader, false);
      logError("Unable to activate LaTeX insert mode", error);
      showError(reader, getString("math-tool-activate-error"));
    } finally {
      state.activatingReaders.delete(reader);
    }
  });
  getToolbarButtons(reader).add(button);
  event.append(button);
  event.doc.defaultView?.requestAnimationFrame(() =>
    relocateToolbarButton(button, event.doc),
  );
}

function watchToolbarDocument(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
  doc: Document,
): void {
  if (state.watchedToolbarDocs.has(doc)) {
    return;
  }
  state.watchedToolbarDocs.add(doc);

  // Zotero's toolbar may activate a tool on `pointerdown`/`mousedown` and
  // suppress the resulting `click`, so a click-only listener would miss the
  // switch and leave math insert mode armed. Listen on all three; the checks
  // are cheap and `cancelMathInsertMode` is idempotent.
  const cancelOnToolbarAction = (event: Event) => {
    const target = event.target as Element | null;
    const button = target?.closest(
      'button,[role="button"],toolbarbutton',
    ) as HTMLElement | null;
    if (
      !button ||
      button.classList.contains("zotero-latex-math-toolbar-button")
    ) {
      return;
    }

    // Preserve the native tool: the user's click will select it, so math
    // insert mode must not reset the reader back to the pointer tool.
    cancelMathInsertMode(reader, { preserveNativeTool: true });
  };

  const cleanups: Array<() => void> = [];
  for (const eventName of ["pointerdown", "mousedown", "click"]) {
    doc.addEventListener(eventName, cancelOnToolbarAction, true);
    cleanups.push(() => {
      doc.removeEventListener(eventName, cancelOnToolbarAction, true);
    });
  }
  state.toolbarDocCleanups.set(doc, cleanups);
}

function relocateToolbarButton(button: HTMLButtonElement, doc: Document): void {
  // rAF 可能在 dispose（按钮已移除）后才执行；已断开连接的按钮直接跳过，
  // 避免被重新插回工具栏。
  if (!button.isConnected) {
    return;
  }
  const nativeButtons = [
    ...doc.querySelectorAll<HTMLElement>(
      'button,[role="button"],toolbarbutton',
    ),
  ].filter((candidate) => candidate !== button);

  if (__env__ === "development") {
    logToolbarPlacementDiagnostics(nativeButtons);
  }

  const textButton =
    nativeButtons.find((candidate) =>
      isFreeTextToolLabel(getButtonLabel(candidate)),
    ) ?? findLastAnnotationToolButton(nativeButtons);

  const targetParent = textButton?.parentElement;
  if (!textButton || !targetParent || targetParent === button.parentElement) {
    if (textButton?.nextSibling && textButton.parentElement) {
      textButton.parentElement.insertBefore(button, textButton.nextSibling);
    }
    return;
  }

  targetParent.insertBefore(button, textButton.nextSibling);
}
