// The Python code editor: syntax highlighting, breakpoints and step markers in the gutter,
// VS Code style carets, completion, Quick Documentation, go to definition, find and replace.
// This file only puts the pieces together; each lives in its own module.

import { h } from "../dom.js";
import { createCompletion } from "../features/completion/index.js";
import { createFindBar } from "../features/find/findBar.js";
import { installClipboardEvents } from "../features/multiCursor/clipboard.js";
import { createQuickDoc } from "../features/quickDoc/index.js";
import { createController } from "./controller.js";
import { buildEditorDom } from "./editorDom.js";
import { createEditorState } from "./editorState.js";
import { installBreakpointClicks } from "./gutter.js";
import { captureState } from "./historyState.js";
import { installInputEvents } from "./inputEvents.js";
import { installKeydown } from "./keydown.js";
import { createMobileKeybar, followOnScreenKeyboard } from "./mobileKeybar.js";
import { refreshAll } from "./render.js";
import { installViewEvents } from "./viewEvents.js";

/**
 * Create a Python editor.
 *
 * Parameters:
 *     Optional:
 *         - options (object):
 *             - value (string): Initial Python source.
 *             - readOnly (boolean): Disable editing when true.
 *             - label (string): Accessible textarea label.
 *             - showMobileBar (boolean): Include the mobile quick-key bar.
 *             - showStatusBar (boolean): Include the caret and indentation status bar.
 *             - onChange (Function): Called with the new code after every edit.
 *             - onRun (Function): Called on Ctrl/Cmd+Enter.
 *             - onComplete (Function): Async (code, line, col) => suggestions.
 *             - onInspect (Function): Async (code, line, col) => symbol or null.
 *             - onBreakpointsChange (Function): Called with a Set of 1-based lines.
 *     Default:
 *         - value: "", readOnly: false, label: "Python code", showMobileBar: true,
 *           showStatusBar: true, every callback null
 * Returns:
 *     object: The controller from editor/controller.js.
 */
export function createPythonEditor({
  value = "",
  readOnly = false,
  label = "Python code",
  showMobileBar = true,
  showStatusBar = true,
  onChange = null,
  onRun = null,
  onComplete = null,
  onInspect = null,
  onBreakpointsChange = null,
} = {}) {
  const dom = buildEditorDom(value, readOnly, label, (mode) => toggleFindBar(mode));
  const editor = createEditorState(dom, readOnly, { onChange, onRun, onComplete, onInspect, onBreakpointsChange });
  editor.currentState = captureState(editor);
  editor.findBar = createFindBar(editor);
  editor.completion = createCompletion(editor);
  editor.quickDoc = createQuickDoc(editor);

  // The status bar's Find and Replace open the bar, or close it when it shows that mode.
  const toggleFindBar = (mode) => {
    if (editor.findBar.mode === mode) {
      editor.findBar.close();
      return;
    }
    editor.findBar.open(mode);
  };

  const shell = h("div", { class: "editor-shell" }, editor.findBar.el, editor.editorBox);
  let stopFollowingKeyboard = () => {};
  if (showMobileBar && !readOnly) {
    const mobileBar = createMobileKeybar(editor);
    shell.append(mobileBar);
    stopFollowingKeyboard = followOnScreenKeyboard(mobileBar, editor.textarea);
  }
  if (showStatusBar) {
    shell.append(editor.statusBar);
  }

  installBreakpointClicks(editor);
  installInputEvents(editor);
  installKeydown(editor);
  installClipboardEvents(editor);
  const stopViewEvents = installViewEvents(editor);
  refreshAll(editor);

  return createController(editor, shell, () => {
    stopViewEvents();
    stopFollowingKeyboard();
  });
}
