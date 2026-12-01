/**
 * 包装 `reader.uninit`：reader 关闭时释放 runtime，并顺手充当"reader 已关闭"的
 * 信号（见 reader/init 的取消逻辑）。
 */

import { disposeRuntime } from "../dispose";
import { logError } from "../../kernel/log";
import { state } from "../../kernel/state";

/**
 * Dispose the runtime when Zotero tears the reader down.
 *
 * `uninit()` is the common teardown path for both reader tabs and reader
 * windows (see Zotero's `ReaderTab.close()` / `ReaderWindow.close()`), so
 * wrapping it guarantees the MutationObservers and window listeners held by
 * the runtime are released when a PDF tab is closed — not just when the whole
 * plugin or window shuts down.
 *
 * 由 `initializeReaderRuntime` 在第一个 await 之前安装：包装同时充当"reader
 * 已关闭"信号，取消还在等待中的初始化（没有 runtime 时只标记、不清理）。
 */
export function patchReaderUninit(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
): void {
  if (state.patchedReaders.has(reader)) {
    return;
  }
  state.patchedReaders.add(reader);

  const originalUninit = reader.uninit?.bind(reader);
  if (!originalUninit) {
    return;
  }

  reader.uninit = () => {
    // 先记关闭并取消 in-flight 初始化：初始化可能正等在一个永不 settle 的
    // promise 上（见 reader/init 与 reader-init-race 那篇 note）。
    state.closedReaders.add(reader);
    state.readerInitAborts.get(reader)?.();
    try {
      const runtime = state.runtimes.get(reader);
      if (runtime) {
        disposeRuntime(runtime);
      }
    } catch (error) {
      logError("Unable to dispose reader runtime", error);
    }
    return originalUninit();
  };
}
