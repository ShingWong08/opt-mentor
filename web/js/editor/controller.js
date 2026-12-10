// What the studio can do with an editor: the object createPythonEditor returns.

import { clearCursors } from "../features/multiCursor/cursorSync.js";
import { lineStartOffset, readCaretPosition } from "../utils/textLayout.js";
import { closePopups } from "./editorState.js";
import { formatDocument } from "./formatDocument.js";
import { refreshGutterAndMarks } from "./gutter.js";
import { resetHistory } from "./historyState.js";
import { refreshAll } from "./render.js";
import { scrollLineIntoView } from "./scrolling.js";

/**
 * Create the editor's controller.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - shell (HTMLElement): The editor's outer element.
 *         - cleanup (Function): Removes the listeners outside the editor.
 * Returns:
 *     object: { el, textarea, value, setStepLines, setErrorLine, setBreakpoints,
 *         getBreakpoints, jumpToLine, setTypography, formatCode, openFindBar, focus, destroy }.
 */
export function createController(editor, shell, cleanup) {
  const { textarea } = editor;
  const refreshMarks = () => refreshGutterAndMarks(editor, readCaretPosition(textarea).line);

  return {
    el: shell,
    textarea,
    get value() {
      return textarea.value;
    },
    // Another document: its undo steps and markers start fresh.
    set value(nextValue) {
      closePopups(editor);
      clearCursors(editor);
      textarea.value = nextValue;
      resetHistory(editor);
      editor.curStepLine = null;
      editor.prevStepLine = null;
      editor.errorLine = null;
      refreshAll(editor);
    },
    setStepLines(nextCurLine, nextPrevLine) {
      editor.curStepLine = nextCurLine;
      editor.prevStepLine = nextPrevLine;
      refreshMarks();
      if (nextCurLine) {
        scrollLineIntoView(editor, nextCurLine);
      }
    },
    setErrorLine(nextErrorLine) {
      editor.errorLine = nextErrorLine;
      refreshMarks();
    },
    setBreakpoints(nextSet) {
      editor.breakpoints.clear();
      for (const eachLine of nextSet) {
        editor.breakpoints.add(eachLine);
      }
      refreshMarks();
    },
    getBreakpoints() {
      return new Set(editor.breakpoints);
    },
    jumpToLine(lineNum) {
      const bounded = Math.min(Math.max(1, lineNum), textarea.value.split("\n").length);
      const offset = lineStartOffset(textarea.value, bounded);
      textarea.focus();
      textarea.setSelectionRange(offset, offset);
      scrollLineIntoView(editor, bounded);
      refreshAll(editor);
    },
    setTypography(typography) {
      // Font, size and line height arrive as CSS variables on <html>; only these need the DOM.
      editor.editorBox.classList.toggle("no-gutter", typography.showLineNumbers === false);
      editor.spacesLabel.textContent = `Spaces: ${typography.tabSize}`;
      refreshAll(editor);
    },
    formatCode() {
      return formatDocument(editor);
    },
    openFindBar(mode = "find") {
      editor.findBar.open(mode);
    },
    focus() {
      textarea.focus();
    },
    destroy() {
      closePopups(editor);
      clearCursors(editor);
      cleanup();
    },
  };
}
