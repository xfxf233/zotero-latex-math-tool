/**
 * Σ 按钮的集合与 active 状态。
 *
 * 工具栏与插入模式都要读写它，单独放这里，避免两个模块互相 import。
 */

import { state } from "../kernel/state";
export function getToolbarButtons(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
): Set<HTMLButtonElement> {
  let buttons = state.toolbarButtons.get(reader);
  if (!buttons) {
    buttons = new Set();
    state.toolbarButtons.set(reader, buttons);
  }
  return buttons;
}

export function setToolbarButtonsActive(
  reader: _ZoteroTypes.ReaderInstance<"pdf">,
  active: boolean,
): void {
  for (const button of getToolbarButtons(reader)) {
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  }
}
