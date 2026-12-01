/**
 * 插入模式与 reader 初始化之间的桥。
 *
 * 插入后要确保渲染 runtime，初始化又要 patch 标注管理器并回调捕获入口；两边直接
 * import 会成环，所以初始化入口由插件启动时注入到这里，两边都只依赖本模块。
 */

import type { ReaderRuntime } from "../kernel/types";
export type ReaderInitializer = (
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
) => Promise<ReaderRuntime>;

let readerInitializer: ReaderInitializer | undefined;

/** 插件启动时登记 reader 初始化入口（`ensureReader`）。 */
export function setReaderInitializer(initializer: ReaderInitializer): void {
  readerInitializer = initializer;
}

export function ensureReaderReady(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
): Promise<ReaderRuntime> {
  if (!readerInitializer) {
    return Promise.reject(new Error("Reader initializer is not configured"));
  }
  return readerInitializer(reader);
}
